// Rotation must actually retire the old token: an agent that leaked the old value has to get 401 at once, and
// the new value has to be the one stored for the next restart. Real Postgres, gated like the other db suites.

import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { Hono } from "hono";
import { withRollback } from "../test-support/with-rollback";
import { rotateAgentTokenRequest } from "./agent-token";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL === undefined) {
  describe("agent token rotation (real Postgres)", () => {
    it.skip("requires TEST_DATABASE_URL", () => {});
  });
} else {
  layer(PgClient.layer({ url: Redacted.make(TEST_DATABASE_URL) }))("agent token rotation (real Postgres)", (it) => {
    it.effect("retires_the_old_token_and_stores_the_new_one", () =>
      withRollback(
        Effect.gen(function* () {
          process.env.AUTH_PASSWORD = "pw";
          process.env.AGENT_API_TOKEN = "old-token";
          const { apiAuthGuard } = yield* Effect.promise(() => import("./auth"));
          const app = new Hono();
          app.use("/api/*", apiAuthGuard());
          app.get("/api/probe", (c) => c.json({ ok: "yes" }));
          const probe = (token: string) =>
            Effect.promise(() => app.request("/api/probe", { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status));

          const before = yield* probe("old-token");
          const rotated = yield* rotateAgentTokenRequest();
          const token = JSON.parse(JSON.stringify(rotated.body)).token;
          const sql = yield* SqlClient;
          const stored = yield* sql<{ value: string }>`SELECT value FROM instance_secret WHERE key = 'agent_api_token'`;
          return { before, oldAfter: yield* probe("old-token"), newAfter: yield* probe(token), stored: stored[0].value, token };
        }),
      ).pipe(
        Effect.map(({ before, oldAfter, newAfter, stored, token }) => {
          assert.strictEqual(before, 200);
          assert.strictEqual(oldAfter, 401);
          assert.strictEqual(newAfter, 200);
          assert.strictEqual(stored, token);
        }),
      ),
    );
  });
}
