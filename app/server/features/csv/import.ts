// CSV import: preview a file, then write it to a manual account.
//
// Rows go through ingestion's applyTransactions, so merchants, categories, rules and transfer detection treat
// them like bank rows. The whole import is one database transaction. An unreadable line refuses all of it, unless
// the person saw those lines and chose to leave them out.
//
// A bank-synced account is refused. SimpleFIN and a CSV describe the same charge with different text and
// sometimes a different day, so nothing can reliably tell a duplicate from a second purchase.

import { randomUUID } from "node:crypto";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { AccountId, AccountType } from "../../../domain/common";
import {
  CsvMapping,
  type CsvImportSummary,
  type CsvPreview,
  type CsvRowError,
} from "../../../domain/csv-import";
import { AccountStore } from "../accounts/account-store";
import { CategorizationStore } from "../categorization/categorization-store";
import { applyTransactions, resolveOptions } from "../ingestion/flows";
import { isLedgeredAccountType, SimpleFinTxn } from "../ingestion/models";
import { runLinkDetection } from "../links/flows";
import { PaycheckStore } from "../paychecks/paycheck-store";
import { RecurringStore } from "../recurring/recurring-store";
import { SettingsStore } from "../settings/settings-store";
import { parseCsv } from "./csv";
import { importIds, readRows, readStatement, type ReadRows, type Statement, suggestMapping } from "./statement";

const PREVIEW_ROWS = 50;
const SHOWN_ERRORS = 20;
/** Each row costs a few queries inside one transaction, so a file has a ceiling. */
const MAX_ROWS = 10_000;

/** The import cannot go ahead, with the reason in words for the person. Nothing was written. */
export class ImportRefused extends Schema.TaggedErrorClass<ImportRefused>()("ImportRefused", {
  status: Schema.Literals([404, 409, 422]),
  message: Schema.String,
  errors: Schema.Array(Schema.Struct({ line: Schema.Number, message: Schema.String })),
}) {}

const refuse = (status: 404 | 409 | 422, message: string, errors: ReadonlyArray<CsvRowError> = []) =>
  new ImportRefused({ status, message, errors: errors.slice(0, SHOWN_ERRORS) });

export class PreviewCsv extends Schema.Class<PreviewCsv>("kumbara/csv/PreviewCsv")({
  csv: Schema.String,
  /** Omit for an account that does not exist yet. */
  account_id: Schema.optionalKey(AccountId),
  /** Omit to use the columns remembered for the account, else a guess. */
  mapping: Schema.optionalKey(CsvMapping),
}) {}

export class ImportCsv extends Schema.Class<ImportCsv>("kumbara/csv/ImportCsv")({
  csv: Schema.String,
  account: Schema.Union([
    Schema.Struct({ id: AccountId }),
    Schema.Struct({ name: Schema.NonEmptyString, type: AccountType }),
  ]),
  mapping: CsvMapping,
  /** How many unreadable lines the person agreed to leave out: a bank's balance or total line, usually. */
  leave_out: Schema.optionalKey(Schema.Number),
}) {}

/** The columns an account was last imported with, reused only for a file with the same column names. */
const Remembered = Schema.fromJsonString(
  Schema.Struct({ columns: Schema.Array(Schema.String), mapping: CsvMapping }),
);
const decodeRemembered = Schema.decodeUnknownEffect(Remembered);
const encodeRemembered = Schema.encodeEffect(Remembered);
const mappingKey = (accountId: AccountId): string => `csv_mapping:${accountId}`;

const decodeAccountId = Schema.decodeUnknownEffect(AccountId);
const decodeAccountType = Schema.decodeUnknownEffect(AccountType);

const statementOf = Effect.fn("csv.statementOf")(function* (csv: string) {
  const records = parseCsv(csv);
  if (records === null) return yield* refuse(422, "A quote in this file never closes, so the rows can't be told apart.");
  const statement = readStatement(records);
  if (statement === null) return yield* refuse(422, "No dates found in this file. Kumbara reads CSV files with commas between columns.");
  if (statement.records.length > MAX_ROWS) {
    return yield* refuse(422, `This file has more than ${MAX_ROWS.toLocaleString("en-US")} rows. Split it and import the parts.`);
  }
  return statement;
});

/** Refuse an account whose transactions come from somewhere else, or that keeps none. Locks the row, so two
 *  imports into one account run one after the other. */
const requireImportable = Effect.fn("csv.requireImportable")(function* (accountId: AccountId) {
  const sql = yield* SqlClient;
  const [account] = yield* sql<{ sfin_account_id: string | null; type: string }>`
    SELECT sfin_account_id, type FROM account WHERE id::text = ${accountId} FOR UPDATE
  `;
  if (account === undefined) return yield* refuse(404, "That account no longer exists.");
  if (account.sfin_account_id !== null) {
    return yield* refuse(409, "This account syncs from your bank, so a CSV would add the same transactions twice.");
  }
  yield* requireLedger(yield* decodeAccountType(account.type).pipe(Effect.orDie));
});

const requireLedger = (type: AccountType) =>
  isLedgeredAccountType(type)
    ? Effect.void
    : Effect.fail(refuse(409, "Kumbara keeps no transactions for investment and stock plan accounts."));

const rememberedMapping = Effect.fn("csv.rememberedMapping")(function* (accountId: AccountId, statement: Statement) {
  const sql = yield* SqlClient;
  const [row] = yield* sql<{ value: string }>`SELECT value FROM settings WHERE key = ${mappingKey(accountId)}`;
  if (row === undefined) return null;
  const saved = yield* decodeRemembered(row.value).pipe(Effect.orElseSucceed(() => null));
  return saved !== null && saved.columns.join("\n") === statement.columns.join("\n") ? saved.mapping : null;
});

/** Which of these ids the account already holds. */
const importedIds = Effect.fn("csv.importedIds")(function* (accountId: AccountId, ids: ReadonlyArray<string>) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient;
  const rows = yield* sql<{ sfin_id: string }>`
    SELECT sfin_id FROM transaction WHERE account_id::text = ${accountId} AND ${sql.in("sfin_id", ids)}
  `;
  return new Set(rows.map((row) => row.sfin_id));
});

const previewOf = (statement: Statement, read: ReadRows, alreadyImported: number): CsvPreview => {
  const dates = read.rows.map((row) => row.date).sort();
  return {
    columns: statement.columns.map((name, index) => ({
      name,
      sample: statement.records.find((record) => (record.cells[index] ?? "") !== "")?.cells[index] ?? "",
    })),
    skipped_lines: statement.skipped_lines,
    mapping: read.mapping,
    date_order: read.date_order,
    rows: read.rows.slice(0, PREVIEW_ROWS),
    row_count: read.rows.length,
    already_imported: alreadyImported,
    first_date: dates.at(0) ?? null,
    last_date: dates.at(-1) ?? null,
    errors: read.errors.slice(0, SHOWN_ERRORS),
    error_count: read.errors.length,
  };
};

/** What an import would do. Writes nothing. */
export const previewCsv = Effect.fn("csv.preview")(function* (input: PreviewCsv) {
  const statement = yield* statementOf(input.csv);
  const accountId = input.account_id;
  if (accountId !== undefined) yield* requireImportable(accountId);
  const remembered = accountId === undefined ? null : yield* rememberedMapping(accountId, statement);
  const read = readRows(statement, input.mapping ?? remembered ?? suggestMapping(statement));
  const already = accountId === undefined ? 0 : (yield* importedIds(accountId, importIds(read.rows))).size;
  return previewOf(statement, read, already);
});

/** Noon UTC, so the day stays the same in every time zone the app may show it in. */
const unixNoon = (date: string): number => Date.parse(`${date}T12:00:00Z`) / 1000;

export const importCsv = Effect.fn("csv.import")(function* (input: ImportCsv, nowIso: string) {
  const statement = yield* statementOf(input.csv);
  const read = readRows(statement, input.mapping);
  if (read.mapping.date_order === null) return yield* refuse(422, "Say whether the dates are month first or day first.");
  if (read.errors.length > 0 && read.errors.length !== input.leave_out) {
    return yield* refuse(422, `Nothing was imported: ${read.errors.length} line(s) can't be read.`, read.errors);
  }

  const accounts = yield* AccountStore;
  const categorization = yield* CategorizationStore;
  const paychecks = yield* PaycheckStore;
  const recurring = yield* RecurringStore;
  const settings = yield* SettingsStore;
  const sql = yield* SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      let accountId: AccountId;
      if ("id" in input.account) {
        accountId = input.account.id;
        yield* requireImportable(accountId);
      } else {
        yield* requireLedger(input.account.type);
        accountId = yield* decodeAccountId(randomUUID());
        yield* accounts.create({ id: accountId, name: input.account.name, type: input.account.type, balance: "0.00" });
      }

      const ids = importIds(read.rows);
      const already = yield* importedIds(accountId, ids);
      const transactions = read.rows
        .map(
          (row, index) =>
            new SimpleFinTxn({
              id: ids[index],
              posted: unixNoon(row.date),
              amount: row.amount,
              description: row.description,
            }),
        )
        .filter((transaction) => !already.has(transaction.id));
      yield* applyTransactions(transactions, accountId, resolveOptions(nowIso));
      const autoCategorized = yield* categorization.autoApplyBatch(accountId);
      // The same passes a bank sync ends with.
      yield* runLinkDetection(nowIso);
      yield* paychecks.applyPending();
      yield* recurring.detect();
      yield* settings.upsert({
        key: mappingKey(accountId),
        value: yield* encodeRemembered({ columns: [...statement.columns], mapping: read.mapping }),
      });

      const summary: CsvImportSummary = {
        account_id: accountId,
        imported: transactions.length,
        already_imported: already.size,
        left_out: read.errors.length,
        auto_categorized: autoCategorized,
      };
      return summary;
    }),
  );
});
