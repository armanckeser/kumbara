// What one merchant has taken from you: twelve months of spend, the year's total, and the latest charges.
// A display projection over streamed rows (R2): sums and sorting, no decisions.

import type { Transaction } from "@/lib/collections";

export interface MonthSpend {
  /** "YYYY-MM". */
  readonly month: string;
  /** Money out minus refunds that month, as a positive number. */
  readonly spent: number;
}

export interface MerchantHistory {
  /** The last twelve months, oldest first, ending with the current month. */
  readonly months: ReadonlyArray<MonthSpend>;
  /** Sum of `months`. */
  readonly yearSpent: number;
  readonly yearCount: number;
  /** Every charge for the merchant, newest first. */
  readonly charges: ReadonlyArray<Transaction>;
}

export const chargeDate = (row: Transaction): string => (row.transacted_at ?? row.posted_at ?? row.created_at).slice(0, 10);

const monthsEndingAt = (month: string, count: number): string[] => {
  const [year, mon] = month.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, mon - 1 - (count - 1 - index), 1));
    return date.toISOString().slice(0, 7);
  });
};

/** A row counts once it is real: not voided, not replaced by its posted copy, and not a transfer. */
const counts = (row: Transaction): boolean =>
  row.status !== "void" && row.superseded_by === null && row.exclusion === "included";

export const merchantHistory = (
  rows: ReadonlyArray<Transaction>,
  merchantKey: string,
  currentMonth: string,
): MerchantHistory => {
  const charges = rows
    .filter((row) => row.merchant_key === merchantKey && counts(row))
    .sort((a, b) => chargeDate(b).localeCompare(chargeDate(a)));
  const months = monthsEndingAt(currentMonth, 12).map((month) => ({ month, spent: 0, count: 0 }));
  const byMonth = new Map(months.map((entry) => [entry.month, entry]));
  for (const row of charges) {
    const entry = byMonth.get(chargeDate(row).slice(0, 7));
    if (entry === undefined) continue;
    entry.spent -= Number.parseFloat(row.amount);
    entry.count += 1;
  }
  return {
    months: months.map(({ month, spent }) => ({ month, spent })),
    yearSpent: months.reduce((sum, entry) => sum + entry.spent, 0),
    yearCount: months.reduce((sum, entry) => sum + entry.count, 0),
    charges,
  };
};
