// Stories HTTP boundary (Pitch 50). Thin handlers: a bad body is a 400, an impossible spec is a 422 with
// every problem and its path, a missing story is a 404. The store and the pure engine decide everything.

import { Effect, Schema } from "effect";
import type { SqlError } from "effect/unstable/sql/SqlError";
import { type HttpResult, result } from "../../http";
import type { StoryNotFound, StorySpecInvalid } from "./errors";
import { StoryStore } from "./stories-store";

type StoryEffect = Effect.Effect<HttpResult, SqlError, StoryStore>;
type StoryFailure = Schema.SchemaError | StorySpecInvalid | StoryNotFound | SqlError;

const handle = <A>(
  run: (store: StoryStore["Service"]) => Effect.Effect<A, StoryFailure>,
  status = 200,
): StoryEffect =>
  Effect.gen(function* () {
    const store = yield* StoryStore;
    const body = yield* run(store);
    return result(status, body);
  }).pipe(
    Effect.catchTag("SchemaError", (error) =>
      Effect.succeed(result(400, { error: "invalid story request", detail: error.message })),
    ),
    Effect.catchTag("StorySpecInvalid", (error) =>
      Effect.succeed(result(422, { error: "the story spec has problems", errors: error.errors })),
    ),
    Effect.catchTag("StoryNotFound", (error) =>
      Effect.succeed(result(404, { error: "story not found", story_id: error.story_id })),
    ),
  );

export const storyCatalogRequest = (now: string): StoryEffect => handle((store) => store.catalog(now));
export const previewStoryRequest = (body: unknown, now: string): StoryEffect =>
  handle((store) => store.preview(body, now));
export const createStoryRequest = (body: unknown, now: string): StoryEffect =>
  handle((store) => store.create(body, now), 201);
export const updateStoryRequest = (id: string, body: unknown, now: string): StoryEffect =>
  handle((store) => store.update(id, body, now));
export const deleteStoryRequest = (id: string): StoryEffect => handle((store) => store.remove(id));
export const storyViewRequest = (id: string, now: string): StoryEffect => handle((store) => store.view(id, now));
export const storyRowsRequest = (
  id: string,
  frame: number,
  block: number,
  key: string | null,
  series: string | null,
  now: string,
): StoryEffect => handle((store) => store.rows(id, frame, block, key, series, now));
