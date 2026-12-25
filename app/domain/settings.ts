// App settings — a generic key/value preference store, defined once and shared by the server upsert
// and the browser's Electric collection (R8: one schema, no FE/server drift).
//
// The DB row is intentionally generic (key + opaque string value) so N future preferences live in one
// table. Each preference's ALLOWED values are a domain enum validated at the consumption boundary, not
// a column constraint — that keeps "flags are enums, not booleans" (R8) on the read side without a
// column-per-preference explosion.

import { Schema } from "effect";

/** A settings row exactly as Electric streams it / the server upserts it. Validated at both boundaries. */
export class SettingsRow extends Schema.Class<SettingsRow>("kumbara/SettingsRow")({
  key: Schema.String,
  value: Schema.String,
  created_at: Schema.String,
  updated_at: Schema.String,
}) {}
