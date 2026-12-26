// Read a bank's CSV as transactions. Pure: no database, no clock.
//
// The rule throughout is that a value which could mean two things is an error on its line, never a guess.

import { createHash } from "node:crypto";
import type { CsvMapping, CsvRow, CsvRowError, DateOrder } from "../../../domain/csv-import";
import type { CsvRecord } from "./csv";

// ---------- cells ----------

const NUMERIC_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/;
const YEAR_FIRST = /^(\d{4})([/.-]?)(\d{2})\2(\d{2})$|^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/;
const MONTH_NAME_FIRST = /^([a-z]{3,9})\.?[ -](\d{1,2}),?[ -](\d{4}|\d{2})$/i;
const DAY_THEN_MONTH_NAME = /^(\d{1,2})[ -]([a-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/i;
const TIME_SUFFIX = /[T ,]+\d{1,2}:\d{2}.*$/;
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const isoDate = (yearText: string, month: number, day: number): string | null => {
  const short = Number(yearText);
  const year = yearText.length === 4 ? short : short < 70 ? 2000 + short : 1900 + short;
  if (year < 1970 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
};

const monthNumber = (name: string): number =>
  MONTHS.findIndex((month) => month.startsWith(name.toLowerCase()) || name.toLowerCase() === "sept" && month === "september") + 1;

/** YYYY-MM-DD, or null when the cell is not a date in this order. */
export const readDate = (cell: string, order: DateOrder): string | null => {
  const text = cell.replace(TIME_SUFFIX, "").trim();
  const yearFirst = YEAR_FIRST.exec(text);
  if (yearFirst !== null) {
    const [, y1, , m1, d1, y2, m2, d2] = yearFirst;
    return isoDate(y1 ?? y2, Number(m1 ?? m2), Number(d1 ?? d2));
  }
  const numeric = NUMERIC_DATE.exec(text);
  if (numeric !== null) {
    const [first, second] = [Number(numeric[1]), Number(numeric[3])];
    return order === "month_first" ? isoDate(numeric[4], first, second) : isoDate(numeric[4], second, first);
  }
  const monthFirst = MONTH_NAME_FIRST.exec(text);
  if (monthFirst !== null) return isoDate(monthFirst[3], monthNumber(monthFirst[1]), Number(monthFirst[2]));
  const dayFirst = DAY_THEN_MONTH_NAME.exec(text);
  if (dayFirst !== null) return isoDate(dayFirst[3], monthNumber(dayFirst[2]), Number(dayFirst[1]));
  return null;
};

/** A signed "1234.50", or null. Refuses "1.234,56" and "12,50": read as US amounts they would be wrong by 100x. */
export const readAmount = (cell: string): string | null => {
  let text = cell.replace(/[\s$]/g, "").replace(/−/g, "-");
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  } else if (/^[+-]/.test(text)) {
    negative = text.startsWith("-");
    text = text.slice(1);
  } else if (text.endsWith("-")) {
    negative = true;
    text = text.slice(0, -1);
  }
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)?(?:\.(\d{0,2})0*)?$/.exec(text);
  if (match === null || !/\d/.test(text)) return null;
  const whole = (match[1] ?? "0").replaceAll(",", "").replace(/^0+(?=\d)/, "");
  if (whole.length > 12) return null; // the ledger column holds twelve digits before the point
  const value = `${whole}.${(match[2] ?? "").padEnd(2, "0")}`;
  return negative && value !== "0.00" ? `-${value}` : value;
};

const isDate = (cell: string): boolean =>
  readDate(cell, "month_first") !== null || readDate(cell, "day_first") !== null;
const flip = (amount: string): string =>
  amount === "0.00" ? amount : amount.startsWith("-") ? amount.slice(1) : `-${amount}`;

// ---------- the file ----------

export interface Statement {
  readonly columns: ReadonlyArray<string>;
  readonly records: ReadonlyArray<CsvRecord>;
  readonly skipped_lines: number;
}

/**
 * Find the column names. Banks put a summary block above them, or leave them out. The names are the first line
 * above the first dated line that is as wide as it, so a first transaction with a broken date stays a
 * transaction (and an error) instead of being taken for the names.
 */
export const readStatement = (records: ReadonlyArray<CsvRecord>): Statement | null => {
  const dated = records.findIndex((record) => record.cells.some(isDate));
  if (dated < 0) return null;
  const cells = records[dated].cells;
  const usedWidth = cells.reduce((width, cell, index) => (cell === "" ? width : index + 1), 0);
  const asWide = records
    .slice(0, dated)
    .findIndex((record) => record.cells.length >= usedWidth && record.cells.length <= cells.length);
  const start = asWide >= 0 ? asWide : Math.max(dated - 1, 0);
  const first = records[start].cells;
  const named = start < dated && !first.some((cell) => readAmount(cell) !== null);
  return {
    columns: (named ? first : cells).map((cell, index) => (named && cell !== "" ? cell : `Column ${index + 1}`)),
    records: records.slice(named ? start + 1 : start),
    skipped_lines: start,
  };
};

/** A first guess at the columns, from their names and the first line. The user sees it and can change it. */
export const suggestMapping = ({ columns, records }: Statement): CsvMapping => {
  const sample = records[0]?.cells ?? [];
  const named = (pattern: RegExp) => columns.findIndex((name) => pattern.test(name));
  const pick = (...candidates: ReadonlyArray<number>) => candidates.find((index) => index >= 0) ?? 0;
  const debit = named(/debit|withdrawal|money out/i);
  const credit = named(/credit|deposit|money in/i);
  const amount = named(/amount/i);
  const date = pick(sample.findIndex(isDate));
  return {
    date,
    description: pick(
      named(/description/i),
      named(/payee|merchant|details|narrative|memo|name/i),
      sample.findIndex((cell) => /[a-z]/i.test(cell) && !isDate(cell)),
    ),
    amount:
      debit >= 0 && credit >= 0 && debit !== credit
        ? { _tag: "Split", debit, credit }
        : {
            _tag: "Signed",
            column: pick(amount, sample.findIndex((cell, index) => index !== date && readAmount(cell) !== null)),
            spending: "negative",
          },
    date_order: null,
  };
};

/** The order the file proves (a 13 or higher can only be a day), or null when nothing in it decides. */
const provenDateOrder = (cells: ReadonlyArray<string>): DateOrder | "undecided" => {
  let undecided = false;
  for (const cell of cells) {
    const monthFirst = readDate(cell, "month_first");
    const dayFirst = readDate(cell, "day_first");
    if (monthFirst === dayFirst) continue; // names the month, starts with the year, is like 05/05, or is no date
    if (dayFirst === null) return "month_first";
    if (monthFirst === null) return "day_first";
    undecided = true;
  }
  return undecided ? "undecided" : "month_first";
};

export interface ReadRows {
  readonly mapping: CsvMapping;
  readonly date_order: "known" | "ambiguous";
  readonly rows: ReadonlyArray<CsvRow>;
  readonly errors: ReadonlyArray<CsvRowError>;
}

/** Read every line through the mapping. Each line ends up in `rows` or in `errors`; none is dropped. With an
 *  unsettled date order both are empty, because no date can be read yet. */
export const readRows = (statement: Statement, requested: CsvMapping): ReadRows => {
  const { records, columns } = statement;
  const cellOf = (record: CsvRecord, column: number): string => record.cells[column] ?? "";
  const proven = provenDateOrder(records.map((record) => cellOf(record, requested.date)));
  const order = proven === "undecided" ? requested.date_order : proven;
  const date_order = proven === "undecided" ? "ambiguous" : "known";
  if (order === null) return { mapping: requested, date_order, rows: [], errors: [] };

  // Some banks write the money-out column as negative numbers. A lone negative among positives is a refund.
  const { amount } = requested;
  const debits =
    amount._tag === "Split"
      ? records.map((record) => readAmount(cellOf(record, amount.debit))).filter((value) => value !== null && value !== "0.00")
      : [];
  const debitsAreNegative = debits.length > 0 && debits.every((value) => value?.startsWith("-"));

  const amountOf = (record: CsvRecord): { readonly value: string } | { readonly problem: string } => {
    if (amount._tag === "Signed") {
      const cell = cellOf(record, amount.column);
      const value = readAmount(cell);
      if (value === null) return { problem: cell === "" ? "no amount" : `"${cell}" is not an amount like 1,234.56` };
      return { value: amount.spending === "negative" ? value : flip(value) };
    }
    const cells = [cellOf(record, amount.debit), cellOf(record, amount.credit)];
    const bad = cells.find((cell) => cell !== "" && readAmount(cell) === null);
    if (bad !== undefined) return { problem: `"${bad}" is not an amount like 1,234.56` };
    const [debit, credit] = cells.map(readAmount);
    const hasDebit = debit !== null && debit !== "0.00";
    const hasCredit = credit !== null && credit !== "0.00";
    if (hasDebit && hasCredit) return { problem: "money out and money in are both filled in" };
    if (hasDebit) return { value: debitsAreNegative ? debit : flip(debit) };
    if (credit === null && debit === null) return { problem: "no amount" };
    return { value: hasCredit ? credit : "0.00" };
  };

  const rows: CsvRow[] = [];
  const errors: CsvRowError[] = [];
  for (const record of records) {
    const { line } = record;
    const dateCell = cellOf(record, requested.date);
    const date = readDate(dateCell, order);
    const description = cellOf(record, requested.description).replace(/\s+/g, " ").trim();
    const money = amountOf(record);
    // An unquoted comma in a description shifts every later cell, so the amount would come from the wrong one.
    if (record.cells.slice(columns.length).some((cell) => cell !== "")) {
      errors.push({ line, message: `${record.cells.length} cells where the file has ${columns.length} columns` });
    } else if (date === null) {
      errors.push({ line, message: dateCell === "" ? "no date" : `"${dateCell}" is not a date` });
    } else if (description === "") errors.push({ line, message: "no description" });
    else if ("problem" in money) errors.push({ line, message: money.problem });
    else rows.push({ line, date, description, amount: money.value });
  }
  return { mapping: { ...requested, date_order: order }, date_order, rows, errors };
};

/**
 * The id each row is stored under (`transaction.sfin_id`), which is what makes a second import add nothing: the
 * same date, amount and description give the same id. The counter keeps two identical purchases on one day
 * apart, and gives them the same two ids in the next file that covers that day.
 */
export const importIds = (rows: ReadonlyArray<CsvRow>): ReadonlyArray<string> => {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = createHash("sha256").update(`${row.date}|${row.amount}|${row.description}`).digest("hex");
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return `csv:${key}:${nth}`;
  });
};
