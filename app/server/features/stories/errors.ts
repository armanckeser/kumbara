// Typed errors for stories (R7), mapped to statuses in the router.

import { Schema } from "effect";

export class StoryNotFound extends Schema.TaggedErrorClass<StoryNotFound>("kumbara/stories/StoryNotFound")(
  "StoryNotFound",
  { story_id: Schema.String },
) {}

/** The spec decoded but says something impossible (an unknown group, a bad window). Every problem is listed
 *  with its JSON path, so an agent can fix them all in one round. */
export class StorySpecInvalid extends Schema.TaggedErrorClass<StorySpecInvalid>("kumbara/stories/StorySpecInvalid")(
  "StorySpecInvalid",
  { errors: Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })) },
) {}
