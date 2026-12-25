// StoryStore — the thin database interpreter for stories (Pitch 50). It loads what the pure engine needs
// (budget lines from BudgetStore, names, link targets, `sql` source rows) and persists story rows. What a
// number means, which rows sit behind it, and which storytelling rules a story breaks are all decided in
// engine.ts.

import { PgClient } from "@effect/sql-pg";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { layer as ReactivityLayer } from "effect/unstable/reactivity/Reactivity";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { BudgetStore } from "../budget/budget-store";
import {
  BUILTIN_DIMENSIONS,
  DataMode,
  StorySpec,
  StoryState,
  type StoryView,
} from "../../../domain/story";
import {
  drillRows,
  lintStory,
  monthsNeeded,
  renderStory,
  validateSpec,
  type EngineContext,
  type LineFact,
  type SqlRow,
} from "./engine";
import { StoryNotFound, StorySpecInvalid } from "./errors";

export class CreateStory extends Schema.Class<CreateStory>("kumbara/stories/CreateStory")({
  spec: StorySpec,
  state: Schema.optionalKey(Schema.Literals(["draft", "published"])),
  author: Schema.optionalKey(Schema.Literals(["agent", "user"])),
}) {}

export class UpdateStory extends Schema.Class<UpdateStory>("kumbara/stories/UpdateStory")({
  spec: Schema.optionalKey(StorySpec),
  state: Schema.optionalKey(StoryState),
}) {}

export class PreviewStory extends Schema.Class<PreviewStory>("kumbara/stories/PreviewStory")({
  spec: StorySpec,
}) {}

const decodeCreate = Schema.decodeUnknownEffect(CreateStory);
const decodeUpdate = Schema.decodeUnknownEffect(UpdateStory);
const decodePreview = Schema.decodeUnknownEffect(PreviewStory);
const decodeSpec = Schema.decodeUnknownEffect(StorySpec);
const decodeMode = Schema.decodeUnknownEffect(DataMode);
const decodeState = Schema.decodeUnknownEffect(StoryState);

const SqlRowSchema = Schema.Struct({
  key: Schema.Unknown,
  value: Schema.Unknown,
  label: Schema.optionalKey(Schema.Unknown),
  series: Schema.optionalKey(Schema.Unknown),
});
const decodeSqlRows = Schema.decodeUnknownEffect(Schema.Array(SqlRowSchema));

/** Postgres's own words ("column x does not exist"), which the SQL client wraps in generic messages. */
const failureReason = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? failureReason(error.cause) : error.message;
};

const LINK_IDS = /kumbara:\/\/(txn|merchant|story)\/([^)?#\s"]+)/g;

/** The app's own database address, signed in as the read-only role migration 0001 creates. */
const readerUrl = (appUrl: string): Redacted.Redacted => {
  const url = new URL(appUrl);
  url.username = "agent_reader";
  url.password = "readonly";
  return Redacted.make(url.toString());
};

interface StoredStory {
  readonly id: string;
  readonly title: string;
  readonly dek: string | null;
  readonly state: string;
  readonly data_mode: string;
  readonly spec: unknown;
  readonly published_at: string | null;
}

export class StoryStore extends Context.Service<StoryStore>()("kumbara/stories/StoryStore", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient;
    const pg = yield* PgClient.PgClient;
    const budget = yield* BudgetStore;

    const currentTxid = Effect.fn("StoryStore.currentTxid")(function* () {
      const rows = yield* sql<{ txid: string }>`SELECT pg_current_xact_id()::xid::text AS txid`;
      return Number.parseInt(rows[0].txid, 10);
    });

    /** Run one agent-written SELECT as the read-only role, in a read-only transaction, with a timeout and a
     *  row cap. Returns the rows, or a message saying why they could not be read.
     *
     *  It signs in as agent_reader on a connection of its own. SET ROLE on the app's connection is no guard:
     *  the query itself can set the role back (set_config) and read the bank feed's access_url. */
    const runSqlSource = Effect.fn("StoryStore.runSqlSource")(function* (query: string) {
      const statement = query.trim().replace(/;\s*$/, "");
      return yield* Effect.gen(function* () {
        if (pg.config.url === undefined) return "The query failed: no database address to sign in to";
        const reader = yield* PgClient.make({ url: readerUrl(Redacted.value(pg.config.url)), maxConnections: 1 });
        return yield* reader.withTransaction(
          Effect.gen(function* () {
            yield* reader.unsafe("SET LOCAL transaction_read_only = on").withoutTransform;
            yield* reader.unsafe("SET LOCAL statement_timeout = 3000").withoutTransform;
            const raw = yield* reader.unsafe(`SELECT * FROM (${statement}) AS story_source LIMIT 500`).withoutTransform;
            const rows = yield* decodeSqlRows(raw);
            return rows.map(
              (row): SqlRow => ({
                key: String(row.key),
                value: Number(row.value),
                ...(row.label === undefined || row.label === null ? {} : { label: String(row.label) }),
                ...(row.series === undefined || row.series === null ? {} : { series: String(row.series) }),
              }),
            );
          }),
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(ReactivityLayer),
        Effect.catch((error) => Effect.succeed(`The query failed: ${failureReason(error)}`)),
      );
    });

    /** Everything the engine needs for one spec, fetched once. */
    const contextFor = Effect.fn("StoryStore.contextFor")(function* (spec: StorySpec, now: string) {
      const today = now.slice(0, 10);
      const range = monthsNeeded(spec, today);
      const budgetLines = range === null ? [] : yield* budget.lineFacts(range.from, range.to, now);
      const [accounts, people, categories] = yield* Effect.all(
        [
          sql<{ id: string; name: string }>`SELECT id::text AS id, name FROM account`,
          sql<{ id: string; name: string }>`SELECT id::text AS id, name FROM person`,
          sql<{ id: string }>`SELECT id::text AS id FROM category`,
        ],
        { concurrency: "unbounded" },
      );
      const accountName = new Map(accounts.map((row) => [row.id, row.name]));
      const personName = new Map(people.map((row) => [row.id, row.name]));
      const lines: LineFact[] = budgetLines.map((line) => ({
        ...line,
        account_name: accountName.get(line.account_id) ?? "Account",
        person_name: line.person_id === null ? null : (personName.get(line.person_id) ?? null),
      }));

      // Only the ids the story links to are checked, so a link check never scans the ledger.
      const text = JSON.stringify(spec);
      const linked = { txn: new Set<string>(), merchant: new Set<string>(), story: new Set<string>() };
      for (const match of text.matchAll(LINK_IDS)) {
        const kind = match[1];
        const id = decodeURIComponent(match[2]);
        if (kind === "txn" || kind === "merchant" || kind === "story") linked[kind].add(id);
      }
      const [txnRows, merchantRows, storyRows] = yield* Effect.all(
        [
          sql<{ id: string }>`SELECT id::text AS id FROM transaction WHERE id::text IN ${sql.in([...linked.txn, ""])}`,
          sql<{ merchant_key: string }>`SELECT merchant_key FROM merchant WHERE merchant_key IN ${sql.in([...linked.merchant, ""])}`,
          sql<{ id: string }>`SELECT id::text AS id FROM story WHERE id::text IN ${sql.in([...linked.story, ""])}`,
        ],
        { concurrency: "unbounded" },
      );

      const sqlRows = new Map<string, ReadonlyArray<SqlRow> | string>();
      for (const [f, frame] of spec.frames.entries()) {
        for (const [b, block] of frame.blocks.entries()) {
          if ("source" in block && block.source.kind === "sql") sqlRows.set(`${f}.${b}`, yield* runSqlSource(block.source.query));
        }
      }

      return {
        today,
        lines,
        sqlRows,
        known: {
          categoryIds: new Set(categories.map((row) => row.id)),
          merchantKeys: new Set(merchantRows.map((row) => row.merchant_key)),
          txnIds: new Set(txnRows.map((row) => row.id)),
          storyIds: new Set(storyRows.map((row) => row.id)),
        },
      } satisfies EngineContext;
    });

    const checkSpec = Effect.fn("StoryStore.checkSpec")(function* (spec: StorySpec, now: string) {
      const errors = validateSpec(spec, now.slice(0, 10));
      if (errors.length > 0) return yield* new StorySpecInvalid({ errors });
    });

    const render = Effect.fn("StoryStore.render")(function* (spec: StorySpec, now: string) {
      const ctx = yield* contextFor(spec, now);
      const frames = renderStory(spec, ctx);
      return { frames, lint: lintStory(spec, frames, ctx) };
    });

    const loadStory = Effect.fn("StoryStore.loadStory")(function* (id: string) {
      const rows = yield* sql<StoredStory>`
        SELECT id::text AS id, title, dek, state, data_mode, spec, published_at::text AS published_at
        FROM story WHERE id::text = ${id}`;
      if (rows.length === 0) return yield* new StoryNotFound({ story_id: id });
      return rows[0];
    });

    /** Validate and compute without saving: what each block will show, plus lint. */
    const preview = Effect.fn("StoryStore.preview")(function* (body: unknown, now: string) {
      const { spec } = yield* decodePreview(body);
      yield* checkSpec(spec, now);
      const { frames, lint } = yield* render(spec, now);
      return {
        id: null,
        title: spec.title,
        dek: spec.dek ?? null,
        state: "draft",
        data_mode: spec.data_mode ?? "live",
        as_of: now,
        frames,
        lint,
      } satisfies StoryView;
    });

    const create = Effect.fn("StoryStore.create")(function* (body: unknown, now: string) {
      const input = yield* decodeCreate(body);
      yield* checkSpec(input.spec, now);
      const state = input.state ?? "published";
      const { lint } = yield* render(input.spec, now);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const txid = yield* currentTxid();
          const rows = yield* sql<{ id: string }>`
            INSERT INTO story (title, dek, author, state, data_mode, spec, published_at)
            VALUES (${input.spec.title}, ${input.spec.dek ?? null}, ${input.author ?? "agent"}, ${state},
                    ${input.spec.data_mode ?? "live"}, ${JSON.stringify(input.spec)}::jsonb,
                    ${state === "published" ? now : null})
            RETURNING id::text AS id`;
          return { id: rows[0].id, txid, lint };
        }),
      );
    });

    const update = Effect.fn("StoryStore.update")(function* (id: string, body: unknown, now: string) {
      const input = yield* decodeUpdate(body);
      const stored = yield* loadStory(id);
      const spec = input.spec ?? (yield* decodeSpec(stored.spec).pipe(Effect.orDie));
      if (input.spec !== undefined) yield* checkSpec(spec, now);
      const state = input.state ?? stored.state;
      const publishing = state === "published" && (stored.state !== "published" || input.spec !== undefined);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const txid = yield* currentTxid();
          yield* sql`
            UPDATE story SET
              title = ${spec.title},
              dek = ${spec.dek ?? null},
              data_mode = ${spec.data_mode ?? "live"},
              spec = ${JSON.stringify(spec)}::jsonb,
              state = ${state},
              published_at = CASE WHEN ${publishing} THEN ${now}::timestamptz ELSE published_at END
            WHERE id::text = ${id}`;
          return { id, txid };
        }),
      );
    });

    const remove = Effect.fn("StoryStore.remove")(function* (id: string) {
      yield* loadStory(id);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const txid = yield* currentTxid();
          yield* sql`DELETE FROM story WHERE id::text = ${id}`;
          return { id, txid };
        }),
      );
    });

    /** The moment a story reads its windows at: now, or the publish time for a frozen, published story. */
    const asOf = (stored: StoredStory, now: string) =>
      stored.data_mode === "frozen" && stored.state === "published" && stored.published_at !== null
        ? new Date(stored.published_at).toISOString()
        : now;

    /** A saved story, rendered. */
    const view = Effect.fn("StoryStore.view")(function* (id: string, now: string) {
      const stored = yield* loadStory(id);
      const spec = yield* decodeSpec(stored.spec).pipe(Effect.orDie);
      const state = yield* decodeState(stored.state).pipe(Effect.orDie);
      const dataMode = yield* decodeMode(stored.data_mode).pipe(Effect.orDie);
      const at = asOf(stored, now);
      const { frames, lint } = yield* render(spec, at);
      return { id, title: stored.title, dek: stored.dek, state, data_mode: dataMode, as_of: at, frames, lint } satisfies StoryView;
    });

    /** The transactions behind one value of one block. */
    const rows = Effect.fn("StoryStore.rows")(function* (
      id: string,
      frame: number,
      block: number,
      key: string | null,
      series: string | null,
      now: string,
    ) {
      const stored = yield* loadStory(id);
      const spec = yield* decodeSpec(stored.spec).pipe(Effect.orDie);
      const ctx = yield* contextFor(spec, asOf(stored, now));
      return { rows: drillRows(spec, ctx, frame, block, key, series) };
    });

    /** What an agent needs to write a valid story without guessing. */
    const catalog = Effect.fn("StoryStore.catalog")(function* (now: string) {
      const [categories, merchants, accounts, people] = yield* Effect.all(
        [
          sql<{ id: string; name: string; bucket: string }>`SELECT id::text AS id, name, bucket FROM category ORDER BY name`,
          sql<{ merchant_key: string; name: string; count: string }>`
            SELECT t.merchant_key, max(COALESCE(t.payee, t.description_raw)) AS name, count(*)::text AS count
            FROM transaction t
            WHERE t.merchant_key IS NOT NULL AND t.status = 'posted'
              AND COALESCE(t.posted_at, t.transacted_at) >= ${now}::timestamptz - interval '12 months'
            GROUP BY t.merchant_key ORDER BY count(*) DESC LIMIT 150`,
          sql<{ id: string; name: string; type: string }>`SELECT id::text AS id, name, type FROM account WHERE enrollment = 'enabled' ORDER BY name`,
          sql<{ id: string; name: string }>`SELECT id::text AS id, name FROM person ORDER BY sort_order, name`,
        ],
        { concurrency: "unbounded" },
      );
      return {
        guide: STORY_GUIDE,
        measures: ["spend", "income", "net", "count", "avg_ticket"],
        dimensions: BUILTIN_DIMENSIONS,
        windows: ["YYYY-MM", "YYYY-MM..YYYY-MM", "this_month", "last_month", "last_N_months (complete months)", "ytd"],
        links: [
          "kumbara://merchant/<merchant_key>?from=YYYY-MM-DD&to=YYYY-MM-DD",
          "kumbara://category/<category id>?from=&to=",
          "kumbara://txn/<transaction id>",
          "kumbara://budget/<YYYY-MM>",
          "kumbara://recurring",
          "kumbara://accounts/<account id>",
          "kumbara://story/<story id>",
        ],
        categories,
        merchants: merchants.map((row) => ({ merchant_key: row.merchant_key, name: row.name, transactions_12mo: Number(row.count) })),
        accounts,
        people,
      };
    });

    return { preview, create, update, remove, view, rows, catalog } as const;
  }),
}) {}

export const StoryStoreLayer = Layer.effect(StoryStore)(StoryStore.make);

/** The short manual the catalog hands an agent with the ids. */
export const STORY_GUIDE = `A story is frames; each frame makes ONE point: a headline sentence, then at most 3 blocks that prove it.
Write every chart/block title as the takeaway ("Groceries fell for 3 months"), never a topic ("Groceries by month").
Never type numbers into charts: every block has a source. Prefer {kind:"metric"}; use {kind:"sql"} (one read-only SELECT returning key, value[, label, series]) only for what metric can't express, and {kind:"snapshot", provenance} for facts from outside the ledger.
Colors are not yours to pick: name the key(s) the reader should look at in focus (one), and the app paints it in the accent and everything else gray.
One or two numbers are a stat, not a chart. Rankings are bar_sorted. Time is a line or bar. A pie only for 2-3 parts.
Use annotations (a point or a "from..to" span on the x axis) and reference_lines (a target) to say what changed and what good looks like.
Define story groups for slices that only make sense in this story ("quick / casual / big night", "weeknight / weekend"); buckets are checked top to bottom and the first match wins, so end with a catch-all (empty when).
Link entities in text with markdown links to kumbara:// URLs. Wrap a phrase in [[mark:<key>]]…[[/mark]] to highlight that key in the frame's charts when the reader touches it.
Call story_preview first: it returns every computed value and lint warnings (prose that disagrees with the data, topic titles, crowded frames). Fix them, then story_create.`;
