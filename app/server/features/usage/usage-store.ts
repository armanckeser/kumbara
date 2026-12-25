// Usage feature — the DB interpreter for the usage log (migration 0330). The browser batches events and
// posts them; this store validates and appends them. No txid: usage_events is never synced back to the
// browser, it exists for the agent's weekly /dogfood pass (read via agent_reader).

import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";

/** "view", "open:plan-sheet", "done:plan", "abandon:plan", "error:save". Lowercase, no spaces. */
const EventName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_.:-]{0,63}$/));

/** One event. props carries ids, counts and choices, never text the user typed. */
export class UsageEvent extends Schema.Class<UsageEvent>("kumbara/usage/UsageEvent")({
  name: EventName,
  at: Schema.optionalKey(Schema.String),
  screen: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  subject: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  props: Schema.optionalKey(Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null]))),
}) {}

export class UsageBatch extends Schema.Class<UsageBatch>("kumbara/usage/UsageBatch")({
  session: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  events: Schema.Array(UsageEvent).check(Schema.isMaxLength(100)),
}) {}

const decodeBatch = Schema.decodeUnknownEffect(UsageBatch);

/** How long events are kept. A year covers seasonal patterns without growing forever. */
const KEEP_DAYS = 365;

/** A client clock can be wrong or hostile: accept its time only within a day of the server's. */
const sane = (at: string | undefined): string | null => {
  if (!at) return null;
  const ms = Date.parse(at);
  return Number.isFinite(ms) && Math.abs(ms - Date.now()) < 86_400_000 ? new Date(ms).toISOString() : null;
};

export class UsageStore extends Context.Service<UsageStore>()("kumbara/usage/UsageStore", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient;

    /** Append a batch. Returns how many events were stored. */
    const record = Effect.fn("UsageStore.record")(function* (body: unknown) {
      const batch = yield* decodeBatch(body);
      for (const event of batch.events) {
        const props = JSON.stringify(event.props ?? {});
        if (props.length > 2000) continue;
        yield* sql`
          INSERT INTO usage_events (at, session, name, screen, subject, props)
          VALUES (COALESCE(${sane(event.at)}::timestamptz, NOW()), ${batch.session}, ${event.name},
                  ${event.screen ?? null}, ${event.subject ?? null}, ${props}::jsonb)
        `;
      }
      yield* sql`DELETE FROM usage_events WHERE at < NOW() - make_interval(days => ${KEEP_DAYS})`;
      return batch.events.length;
    });

    return { record } as const;
  }),
}) {}

export const UsageStoreLayer = Layer.effect(UsageStore)(UsageStore.make);
