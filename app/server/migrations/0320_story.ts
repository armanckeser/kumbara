// 0320 — story (Pitch 50): an agent-written data story. `spec` is the validated StorySpec (domain/story.ts);
// every number in it is computed at read time from the ledger. A `frozen` story resolves its relative
// windows ("last 3 months") against `published_at` instead of today. Electric streams the row for the Stories list.
// One statement per sql.unsafe(...).withoutTransform (0001-* discipline).

import { Effect } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";

const STATEMENTS: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS story (
     id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     title        TEXT NOT NULL,
     dek          TEXT,
     author       TEXT NOT NULL DEFAULT 'agent' CHECK (author IN ('agent', 'user')),
     state        TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'archived')),
     data_mode    TEXT NOT NULL DEFAULT 'live' CHECK (data_mode IN ('live', 'frozen')),
     spec         JSONB NOT NULL,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     published_at TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_story_state ON story (state, updated_at DESC)`,
  `DROP TRIGGER IF EXISTS story_touch ON story`,
  `CREATE TRIGGER story_touch BEFORE UPDATE ON story FOR EACH ROW EXECUTE FUNCTION touch_updated_at()`,
];

export default Effect.gen(function* () {
  const sql = yield* SqlClient;
  for (const statement of STATEMENTS) {
    yield* sql.unsafe(statement).withoutTransform;
  }
});
