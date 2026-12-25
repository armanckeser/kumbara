// Usage HTTP boundary. The browser sends batches with navigator.sendBeacon, which posts text/plain (a
// JSON content type would need a CORS preflight a beacon cannot make), so the body arrives as a string.

import { Effect } from "effect";
import type { SqlError } from "effect/unstable/sql/SqlError";
import { type HttpResult, result } from "../../http";
import { UsageStore } from "./usage-store";

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Record a batch of usage events. Bad JSON or a bad event -> 400; otherwise 200 { stored }. */
export const recordUsageRequest = (text: string): Effect.Effect<HttpResult, SqlError, UsageStore> =>
  Effect.gen(function* () {
    const store = yield* UsageStore;
    const stored = yield* store.record(parse(text));
    return result(200, { stored });
  }).pipe(
    Effect.catchTag("SchemaError", (error) => Effect.succeed(result(400, { error: "invalid usage batch", detail: error.message }))),
  );
