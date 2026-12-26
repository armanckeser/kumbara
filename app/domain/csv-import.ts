// How a bank's CSV columns map onto a transaction, and what a preview of one file looks like. Shared by the
// server, which does all the reading, and the import dialog, which only shows it (R2, R8).

import { Schema } from "effect";

export const DateOrder = Schema.Literals(["month_first", "day_first"]);
export type DateOrder = typeof DateOrder.Type;

/** One signed column. Some card exports write purchases as positive numbers, so `spending` says which sign is
 *  money out. */
export const SignedAmount = Schema.Struct({
  _tag: Schema.Literal("Signed"),
  column: Schema.Number,
  spending: Schema.Literals(["negative", "positive"]),
});

/** Money out and money in in separate columns. */
export const SplitAmount = Schema.Struct({
  _tag: Schema.Literal("Split"),
  debit: Schema.Number,
  credit: Schema.Number,
});

/** Columns are positions, so a file without column names works too. A null `date_order` means nobody has said
 *  yet whether 03/04 is March or April. */
export const CsvMapping = Schema.Struct({
  date: Schema.Number,
  description: Schema.Number,
  amount: Schema.Union([SignedAmount, SplitAmount]),
  date_order: Schema.NullOr(DateOrder),
});
export type CsvMapping = typeof CsvMapping.Type;

export interface CsvRow {
  readonly line: number;
  readonly date: string; // YYYY-MM-DD
  readonly description: string;
  readonly amount: string; // signed, money out negative
}

export interface CsvRowError {
  readonly line: number;
  readonly message: string;
}

export interface CsvPreview {
  readonly columns: ReadonlyArray<{ readonly name: string; readonly sample: string }>;
  /** Lines above the column names (a bank's title or summary block) that are not read as transactions. */
  readonly skipped_lines: number;
  readonly mapping: CsvMapping;
  /** "ambiguous" when every date in the file reads both ways, so only the user can settle the order. */
  readonly date_order: "known" | "ambiguous";
  readonly rows: ReadonlyArray<CsvRow>; // the first ones, for looking at
  readonly row_count: number;
  readonly already_imported: number;
  readonly first_date: string | null;
  readonly last_date: string | null;
  readonly errors: ReadonlyArray<CsvRowError>; // the first ones
  readonly error_count: number;
}

export interface CsvImportSummary {
  readonly account_id: string;
  readonly imported: number;
  readonly already_imported: number;
  readonly left_out: number;
  readonly auto_categorized: number;
}
