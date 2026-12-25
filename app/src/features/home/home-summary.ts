// Pure projections behind the Today page. Each number is the same one the page it links to shows.

import type { TransactionGroupItem } from "../transactions/group-item";
import { inboxQuestions } from "../transactions/inbox-questions";

/** Sum a set of accounts' numeric balances — the ONE net-worth/net-balance arithmetic (R2), shared by the
 *  accounts registry's group-net header and the Home net-worth card so the two always agree. The input is the
 *  override-aware `balanceValue` (effectiveBalance, decided in domain/account); this only adds them up. */
export const sumBalances = (items: ReadonlyArray<{ readonly balanceValue: number }>): number =>
  items.reduce((sum, item) => sum + item.balanceValue, 0);

/** How many open inbox questions remain — the SAME projection the /inbox route shows in its header
 *  (inboxQuestions over the anomaly-filtered items). Reused by the Home inbox card + its nav badge so the
 *  count is defined once. An empty/all-clear ledger is 0. */
export const openInboxQuestionCount = (items: ReadonlyArray<TransactionGroupItem>): number =>
  inboxQuestions(items.filter((item) => item.isAnomaly)).length;

/** Money you can spend now: checking, savings and cash, without cards, loans or investments. */
export const cashTotal = (
  items: ReadonlyArray<{ readonly type: string; readonly balanceValue: number }>,
): number => sumBalances(items.filter((item) => CASH_TYPES.has(item.type)));

const CASH_TYPES: ReadonlySet<string> = new Set(["checking", "savings", "cash"]);

const INVESTED_TYPES: ReadonlySet<string> = new Set(["investment", "stock_plan"]);
const OWED_TYPES: ReadonlySet<string> = new Set(["credit_card", "loan"]);

export interface WealthSplit {
  readonly net: number;
  readonly cash: number;
  readonly invested: number;
  /** What cards and loans hold against you, as a positive number. */
  readonly owed: number;
}

/** Net worth and the three parts a person asks about: what I can spend, what is invested, what I owe. */
export const wealthSplit = (
  items: ReadonlyArray<{ readonly type: string; readonly balanceValue: number }>,
): WealthSplit => ({
  net: sumBalances(items),
  cash: cashTotal(items),
  invested: sumBalances(items.filter((item) => INVESTED_TYPES.has(item.type))),
  owed: -sumBalances(items.filter((item) => OWED_TYPES.has(item.type))),
});
