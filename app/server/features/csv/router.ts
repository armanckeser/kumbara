// CSV HTTP boundary. A refused import carries its reason (and the lines at fault) for the dialog to show.

import { Effect, Schema } from "effect";
import { result } from "../../http";
import { exportTransactions } from "./export";
import { ImportCsv, importCsv, PreviewCsv, previewCsv } from "./import";

const decodePreview = Schema.decodeUnknownEffect(PreviewCsv);
const decodeImport = Schema.decodeUnknownEffect(ImportCsv);

const invalid = (error: { readonly message: string }) =>
  Effect.succeed(result(400, { error: "invalid csv request", detail: error.message }));
const refused = (error: { readonly status: number; readonly message: string; readonly errors: unknown }) =>
  Effect.succeed(result(error.status, { error: error.message, errors: error.errors }));

export const previewCsvRequest = (body: unknown) =>
  decodePreview(body).pipe(
    Effect.flatMap(previewCsv),
    Effect.map((preview) => result(200, preview)),
    Effect.catchTags({ SchemaError: invalid, ImportRefused: refused }),
  );

export const importCsvRequest = (body: unknown, nowIso: string) =>
  decodeImport(body).pipe(
    Effect.flatMap((input) => importCsv(input, nowIso)),
    Effect.map((summary) => result(200, summary)),
    Effect.catchTags({ SchemaError: invalid, ImportRefused: refused }),
  );

/** 200 with the CSV text as the body; the handler sends it as a download. */
export const exportCsvRequest = () => exportTransactions().pipe(Effect.map((csv) => result(200, csv)));
