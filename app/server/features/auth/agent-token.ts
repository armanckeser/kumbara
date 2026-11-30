// Rotate the agent token the app generated (boot.ts stores it in instance_secret). The new value is written
// first, then swapped into process.env, so a failed write leaves the old token working. Every agent holding the
// old token gets 401 from then on. Who may call this is decided in auth.ts (agentTokenRotationRefusal).

import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import type { SqlError } from "effect/unstable/sql/SqlError";
import { type HttpResult, result } from "../../http";

export const rotateAgentTokenRequest = (): Effect.Effect<HttpResult, SqlError, SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const token = randomBytes(32).toString("base64url");
    yield* sql`
      INSERT INTO instance_secret (key, value) VALUES ('agent_api_token', ${token})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `;
    process.env.AGENT_API_TOKEN = token;
    return result(200, { signIn: "on", token, source: "generated" });
  });
