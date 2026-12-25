// 0330 — usage_events: what the user did in the app, so the weekly /dogfood pass can learn from
// behavior instead of guessing. One row per event: screen views, sheets opened, jobs finished, flows
// abandoned, errors seen. Never the content the user typed (names, notes, amounts): ids and counts only.
// The agent reads it through agent_reader (default privileges from 0001). Kept a year, pruned on write.
// See the dogfood skill's references/usage-log.md.
//
// One sql.unsafe(stmt).withoutTransform per statement (matches the 0001 discipline).

import { Effect } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";

const STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS usage_events (
     id       BIGSERIAL PRIMARY KEY,
     at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     session  TEXT NOT NULL,
     name     TEXT NOT NULL,
     screen   TEXT,
     subject  TEXT,
     props    JSONB NOT NULL DEFAULT '{}'::jsonb
   )`,
  `CREATE INDEX IF NOT EXISTS usage_events_at ON usage_events (at)`,
  `CREATE INDEX IF NOT EXISTS usage_events_name_at ON usage_events (name, at)`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient;
  for (const statement of STATEMENTS) {
    yield* sql.unsafe(statement).withoutTransform;
  }
});
