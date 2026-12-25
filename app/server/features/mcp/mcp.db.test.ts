// The MCP endpoint against a REAL Postgres. The defects it guards are in what an AI client is told:
// a voided duplicate counted as spending, a transfer between the user's own accounts listed as uncategorized
// spending, a date shifted a day by the server's time zone, and a protocol version the client can't speak.
// Gated on TEST_DATABASE_URL like the other *.db.test.ts suites:
//   TEST_DATABASE_URL=postgresql://postgres:password@localhost:5433/app npx vitest run server/features/mcp

import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { withRollback } from "../test-support/with-rollback";
import { BudgetStoreLayer } from "../budget/budget-store";
import { StoryStoreLayer } from "../stories/stories-store";
import { mcpRequest } from "./mcp";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const NOW = "2026-06-01T00:00:00Z";

const call = (id: number, method: string, params?: unknown) => mcpRequest({ jsonrpc: "2.0", id, method, params }, NOW);
const json = (body: unknown) => JSON.parse(JSON.stringify(body));
const toolText = (body: unknown): string => json(body).result.content[0].text;

if (TEST_DATABASE_URL === undefined) {
  describe("MCP endpoint (real Postgres)", () => {
    it.skip("requires TEST_DATABASE_URL", () => {});
  });
} else {
  const TestLayer = StoryStoreLayer.pipe(
    Layer.provideMerge(BudgetStoreLayer),
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(TEST_DATABASE_URL) })),
  );

  const seed = Effect.gen(function* () {
    const sql = yield* SqlClient;
    const [account] = yield* sql<{ id: string }>`
      INSERT INTO account ${sql.insert({ sfin_account_id: "ACT-mcp", name: "MCP Checking", type: "checking", enrollment: "enabled" })}
      RETURNING id::text AS id`;
    const txn = (amount: string, status: string, exclusion: string, tag: string) =>
      sql`INSERT INTO transaction ${sql.insert({
        account_id: account.id,
        amount,
        status,
        exclusion,
        payee: `Mcpcoffee ${tag}`,
        posted_at: "2026-05-15T00:00:00Z",
        description_raw: `MCPCOFFEE ${tag}`,
        import_hash: `hash-mcp-${tag}`,
      })}`;
    yield* txn("-4.50", "posted", "included", "kept");
    yield* txn("-4.50", "void", "included", "voided");
    yield* txn("-900.00", "posted", "excluded", "transfer");
  });

  layer(TestLayer)("MCP endpoint (real Postgres)", (it) => {
    it.effect("search_leaves_out_voided_rows_and_dates_stay_on_their_day", () =>
      withRollback(
        Effect.gen(function* () {
          yield* seed;
          return yield* call(1, "tools/call", { name: "search_transactions", arguments: { merchant: "mcpcoffee" } });
        }),
      ).pipe(
        Effect.map((reply) => {
          const rows: Array<{ payee: string; date: string }> = JSON.parse(toolText(reply.body));
          assert.deepStrictEqual(rows.map((row) => row.payee).sort(), ["Mcpcoffee kept", "Mcpcoffee transfer"]);
          assert.deepStrictEqual([...new Set(rows.map((row) => row.date))], ["2026-05-15"]);
        }),
      ),
    );

    it.effect("uncategorized_leaves_out_transfers_between_own_accounts", () =>
      withRollback(
        Effect.gen(function* () {
          yield* seed;
          return yield* call(2, "tools/call", { name: "search_transactions", arguments: { merchant: "mcpcoffee", only: "uncategorized" } });
        }),
      ).pipe(
        Effect.map((reply) => {
          const rows: Array<{ payee: string }> = JSON.parse(toolText(reply.body));
          assert.deepStrictEqual(rows.map((row) => row.payee), ["Mcpcoffee kept"]);
        }),
      ),
    );

    it.effect("answers_the_clients_protocol_version_and_falls_back_to_the_newest", () =>
      Effect.gen(function* () {
        const known = yield* call(3, "initialize", { protocolVersion: "2025-06-18" });
        const unknown = yield* call(4, "initialize", { protocolVersion: "2099-01-01" });
        assert.strictEqual(json(known.body).result.protocolVersion, "2025-06-18");
        assert.strictEqual(json(unknown.body).result.protocolVersion, "2025-11-25");
      }),
    );

    it.effect("acknowledges_notifications_without_a_body_and_rejects_unknown_methods", () =>
      Effect.gen(function* () {
        const notification = yield* mcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" }, NOW);
        assert.strictEqual(notification.status, 202);
        const unknown = yield* call(5, "resources/write");
        assert.strictEqual(json(unknown.body).error.code, -32601);
      }),
    );
  });
}
