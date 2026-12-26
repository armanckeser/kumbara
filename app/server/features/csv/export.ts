// CSV export: every transaction the ledger shows, in one file.

import { Effect } from "effect";
import { SqlClient } from "effect/unstable/sql/SqlClient";
import { quoteCell, textCell } from "./csv";

interface ExportRow {
  readonly date: string;
  readonly account: string;
  readonly description: string;
  readonly payee: string | null;
  readonly amount: string;
  readonly category: string | null;
  readonly person: string | null;
  readonly note: string | null;
  readonly status: string;
  readonly budget: string;
}

const COLUMNS = ["Date", "Account", "Description", "Payee", "Amount", "Category", "Person", "Note", "Status", "Budget"];

/** Voided rows stay out: they are pending charges that settled as another row or never settled. */
export const exportTransactions = Effect.fn("csv.export")(function* () {
  const sql = yield* SqlClient;
  const rows = yield* sql<ExportRow>`
    SELECT
      to_char(COALESCE(t.posted_at, t.transacted_at, t.first_seen_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
      a.name AS account,
      t.description_raw AS description,
      t.payee,
      t.amount::text AS amount,
      c.name AS category,
      p.name AS person,
      t.note,
      t.status,
      t.exclusion AS budget
    FROM transaction t
    JOIN account a ON a.id = t.account_id
    LEFT JOIN category c ON c.id = t.category_id
    LEFT JOIN person p ON p.id = t.person_id
    WHERE t.status <> 'void'
    ORDER BY 1 DESC, a.name, t.id
  `;
  const lines = rows.map((row) =>
    [
      row.date,
      textCell(row.account),
      textCell(row.description),
      textCell(row.payee ?? ""),
      quoteCell(row.amount), // our own number: a leading minus has to stay a minus
      textCell(row.category ?? ""),
      textCell(row.person ?? ""),
      textCell(row.note ?? ""),
      row.status,
      row.budget,
    ].join(","),
  );
  return `${[COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
});
