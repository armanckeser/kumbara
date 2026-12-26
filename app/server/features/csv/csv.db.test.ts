// CSV import and export against a real Postgres. Every transaction is invented and rolled back.

import { assert, describe, it, layer } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { AccountStoreLayer } from "../accounts/account-store";
import { CategorizationStoreLayer } from "../categorization/categorization-store";
import { IngestStoreLayer } from "../ingestion/ingest-store";
import { LinksStoreLayer } from "../links/links-store";
import { MerchantResolverLayer } from "../normalization/merchant-resolver";
import { PaycheckStoreLayer } from "../paychecks/paycheck-store";
import { RecurringStoreLayer } from "../recurring/recurring-store";
import { SettingsStoreLayer } from "../settings/settings-store";
import { withRollback } from "../test-support/with-rollback";
import { exportCsvRequest, importCsvRequest, previewCsvRequest } from "./router";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const NOW = "2026-02-01T12:00:00Z";
const MAPPING = {
  date: 0,
  description: 1,
  amount: { _tag: "Signed", column: 2, spending: "negative" },
  date_order: null,
};
const CSV = "Date,Description,Amount\n2026-01-15,ZQ CAFE,-4.50\n2026-01-15,ZQ CAFE,-4.50\n2026-01-16,ZQ BOOKSHOP,-20.00\n";

if (TEST_DATABASE_URL === undefined) {
  describe("CSV (real Postgres)", () => {
    it.skip("requires TEST_DATABASE_URL", () => {});
  });
} else {
  const PlatformLayer = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
  const TestLayer = Layer.mergeAll(
    AccountStoreLayer,
    IngestStoreLayer,
    LinksStoreLayer,
    PaycheckStoreLayer,
    RecurringStoreLayer,
    SettingsStoreLayer,
    MerchantResolverLayer,
    CategorizationStoreLayer,
  ).pipe(
    Layer.provide(PlatformLayer),
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(TEST_DATABASE_URL) })),
  );

  const addAccount = Effect.fn(function* (fields: { readonly type?: string; readonly sfin_account_id?: string } = {}) {
    const sql = yield* SqlClient;
    const [row] = yield* sql<{ id: string }>`
      INSERT INTO account ${sql.insert({ name: "Test Card", type: "checking", class: "asset", enrollment: "enabled", ...fields })}
      RETURNING id::text AS id
    `;
    return row.id;
  });
  const ledger = Effect.fn(function* (accountId: string) {
    const sql = yield* SqlClient;
    return yield* sql<{ description_raw: string; category: string | null; day: string }>`
      SELECT t.description_raw, c.name AS category, (t.posted_at AT TIME ZONE 'UTC')::date::text AS day
      FROM transaction t LEFT JOIN category c ON c.id = t.category_id
      WHERE t.account_id::text = ${accountId} ORDER BY t.posted_at, t.description_raw
    `;
  });

  layer(TestLayer)("CSV (real Postgres)", (it) => {
    it.effect("keeps two identical purchases, and a second import of the same file adds nothing", () =>
      withRollback(
        Effect.gen(function* () {
          const id = yield* addAccount();
          const body = { csv: CSV, account: { id }, mapping: MAPPING };
          const first = yield* importCsvRequest(body, NOW);
          const second = yield* importCsvRequest(body, NOW);
          assert.deepInclude(first, { status: 200 });
          assert.deepInclude(first.body as object, { imported: 3, already_imported: 0 });
          assert.deepInclude(second.body as object, { imported: 0, already_imported: 3 });
          assert.deepStrictEqual(
            (yield* ledger(id)).map((row) => `${row.day} ${row.description_raw}`),
            ["2026-01-15 ZQ CAFE", "2026-01-15 ZQ CAFE", "2026-01-16 ZQ BOOKSHOP"],
          );
        }),
      ),
    );

    it.effect("files a merchant the household already categorized", () =>
      withRollback(
        Effect.gen(function* () {
          const sql = yield* SqlClient;
          const id = yield* addAccount();
          yield* importCsvRequest({ csv: CSV, account: { id }, mapping: MAPPING }, NOW);
          const [category] = yield* sql<{ id: string }>`
            INSERT INTO category ${sql.insert({ name: "ZQ Reading", bucket: "wants" })} RETURNING id::text AS id
          `;
          yield* sql`UPDATE merchant SET default_category_id = ${category.id}, source = 'learned'
                     WHERE id = (SELECT merchant_id FROM transaction WHERE description_raw = 'ZQ BOOKSHOP' LIMIT 1)`;
          const csv = "Date,Description,Amount\n2026-01-20,ZQ BOOKSHOP,-9.00\n";
          yield* importCsvRequest({ csv, account: { id }, mapping: MAPPING }, NOW);
          assert.deepInclude((yield* ledger(id)).at(-1), { day: "2026-01-20", category: "ZQ Reading" });
        }),
      ),
    );

    it.effect("writes nothing, not even the new account, when one line is unreadable", () =>
      withRollback(
        Effect.gen(function* () {
          const sql = yield* SqlClient;
          const reply = yield* importCsvRequest(
            { csv: `${CSV}2026-01-17,ZQ BROKEN,twelve\n`, account: { name: "ZQ New", type: "checking" }, mapping: MAPPING },
            NOW,
          );
          assert.strictEqual(reply.status, 422);
          assert.deepStrictEqual((reply.body as { errors: unknown }).errors, [
            { line: 5, message: '"twelve" is not an amount like 1,234.56' },
          ]);
          assert.strictEqual((yield* sql`SELECT 1 FROM account WHERE name = 'ZQ New'`).length, 0);
        }),
      ),
    );

    it.effect("leaves out unreadable lines only when their exact number is agreed to", () =>
      withRollback(
        Effect.gen(function* () {
          const id = yield* addAccount();
          const body = {
            csv: "Date,Description,Amount\n01/14/2026,Beginning balance as of 01/14/2026,\n01/15/2026,ZQ CAFE,-4.50\n",
            account: { id },
            mapping: MAPPING,
          };
          assert.strictEqual((yield* importCsvRequest({ ...body, leave_out: 2 }, NOW)).status, 422);
          const reply = yield* importCsvRequest({ ...body, leave_out: 1 }, NOW);
          assert.deepInclude(reply.body as object, { imported: 1, left_out: 1 });
          assert.deepStrictEqual((yield* ledger(id)).map((row) => row.description_raw), ["ZQ CAFE"]);
        }),
      ),
    );

    it.effect("refuses a bank-synced account and an investment account", () =>
      withRollback(
        Effect.gen(function* () {
          const synced = yield* addAccount({ sfin_account_id: "ACT-csv-test" });
          const invested = yield* addAccount({ type: "investment" });
          for (const id of [synced, invested]) {
            assert.strictEqual((yield* previewCsvRequest({ csv: CSV, account_id: id })).status, 409);
            assert.strictEqual((yield* importCsvRequest({ csv: CSV, account: { id }, mapping: MAPPING }, NOW)).status, 409);
            assert.strictEqual((yield* ledger(id)).length, 0);
          }
        }),
      ),
    );

    it.effect("remembers the columns for the account, and drops them for a file with other columns", () =>
      withRollback(
        Effect.gen(function* () {
          const mapping = { ...MAPPING, amount: { _tag: "Signed", column: 2, spending: "positive" } };
          const created = yield* importCsvRequest({ csv: CSV, account: { name: "ZQ New", type: "credit_card" }, mapping }, NOW);
          const account_id = (created.body as { account_id: string }).account_id;
          const next = "Date,Description,Amount\n2026-01-15,ZQ CAFE,-4.50\n2026-01-30,ZQ CAFE,3.00\n";
          const same = (yield* previewCsvRequest({ csv: next, account_id })).body;
          assert.deepInclude(same as object, { already_imported: 1, row_count: 2 });
          assert.deepStrictEqual((same as { mapping: { amount: unknown } }).mapping.amount, mapping.amount);
          const other = (yield* previewCsvRequest({ csv: "Amount,Date,Description\n1.00,2026-01-30,ZQ CAFE\n", account_id })).body;
          assert.deepInclude((other as { mapping: object }).mapping, {
            date: 1,
            amount: { _tag: "Signed", column: 0, spending: "negative" },
          });
        }),
      ),
    );

    it.effect("exports what was imported, with formulas made harmless and amounts left as numbers", () =>
      withRollback(
        Effect.gen(function* () {
          const csv = 'Date,Description,Amount\n2026-01-15,"=cmd(""x""),ZQ",-1234.50\n';
          yield* importCsvRequest({ csv, account: { name: "ZQ New", type: "checking" }, mapping: MAPPING }, NOW);
          const text = String((yield* exportCsvRequest()).body);
          const line = text.split("\r\n").find((candidate) => candidate.includes("ZQ New"));
          assert.isTrue(line?.startsWith(`2026-01-15,ZQ New,"'=cmd(""x""),ZQ",`), line);
          assert.isTrue(line?.includes(",-1234.50,"), line);
        }),
      ),
    );
  });
}
