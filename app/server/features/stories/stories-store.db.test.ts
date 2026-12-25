// Regression tests for a story's `sql` sources against a REAL Postgres. An agent writes that query, so it must
// never reach what agent_reader can't read: the bank feed's access_url (`connection`) and `instance_secret`.
// Gated on TEST_DATABASE_URL.

import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import { BudgetStoreLayer } from "../budget/budget-store";
import { StoryStore, StoryStoreLayer } from "./stories-store";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL === undefined) {
  describe("StoryStore sql sources (real Postgres)", () => {
    it.skip("requires TEST_DATABASE_URL — set it to run the DB-interpreter suite", () => {});
  });
} else {
  const SqlLayer = PgClient.layer({ url: Redacted.make(TEST_DATABASE_URL) });
  const TestLayer = StoryStoreLayer.pipe(Layer.provide(BudgetStoreLayer), Layer.provide(SqlLayer));

  const blockFor = (query: string) =>
    Effect.gen(function* () {
      const stories = yield* StoryStore;
      const spec = {
        title: "T",
        frames: [{ headline: "A custom query here", blocks: [{ type: "stat", label: "x", source: { kind: "sql", query } }] }],
      };
      const view = yield* stories.preview({ spec }, "2030-04-15T12:00:00Z");
      return view.frames[0].blocks[0];
    });

  layer(TestLayer)("StoryStore sql sources (real Postgres)", (it) => {
    it.effect("runs a plain SELECT", () =>
      Effect.gen(function* () {
        const block = yield* blockFor("SELECT 'a' AS key, 42 AS value");
        assert.strictEqual(block.error, null);
        assert.deepStrictEqual(block.data, { type: "stat", value: 42, compare: null, sparkline: [] });
      }),
    );

    it.effect("can't read the bank connection", () =>
      Effect.gen(function* () {
        const block = yield* blockFor("SELECT access_url AS key, 1 AS value FROM connection");
        assert.include(block.error ?? "", "permission denied for table connection");
      }),
    );

    it.effect("can't take the app's own role back from inside the query", () =>
      Effect.gen(function* () {
        const block = yield* blockFor("SELECT set_config('role', 'postgres', true) AS key, 1 AS value");
        assert.include(block.error ?? "", "permission denied to set role");
      }),
    );
  });
}
