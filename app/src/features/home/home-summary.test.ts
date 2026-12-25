// Pure projection tests for the Home dashboard's four summary cards (Pitch 27).
//
// Home is a glance whose whole promise is "the number matches when you tap through" — so these tests pin
// each card's figure to a hardcoded literal from a fixture AND, for net worth, to the SAME projection the
// accounts registry group-net header uses (sumBalances). No business logic here; just that the reused
// projections format the already-decided state correctly, including the empty-ledger / no-summary cases.

import { assert, describe, it } from "@effect/vitest";
import { cashTotal, openInboxQuestionCount, sumBalances, wealthSplit } from "./home-summary";
import type { TransactionGroupItem } from "../transactions/group-item";

// A minimal fixture item: only the two fields the Home inbox projection reads (isAnomaly to filter,
// category_id/links flow through inboxQuestions). The rest of TransactionGroupItem is irrelevant to the
// count, so we cast a partial shape rather than fabricate a whole grouped transaction.
const anomalyItem = (overrides: Partial<TransactionGroupItem>): TransactionGroupItem =>
  ({
    id: "t-" + Math.random().toString(36).slice(2),
    payee: "Fixture",
    merchant_key: null,
    account_id: "a-1",
    accountName: "Checking",
    category_id: null,
    category: null,
    bucket: null,
    likelyCategory: null,
    state: "Posted",
    exclusion: "included",
    isAnomaly: false,
    amountValue: -10,
    date: "2026-06-01",
    description_raw: "FIXTURE",
    imported_payee: null,
    legCount: 0,
    suggestion: null,
    refundOf: null,
    // group is unused by the inbox-question projection paths these tests hit (all fixture items share one
    // merchant_key of null, so each is its own question); a bare object satisfies the structural read.
    group: { primary: { id: "t" }, legs: [] } as unknown as TransactionGroupItem["group"],
    ...overrides,
  }) as TransactionGroupItem;

describe("sumBalances", () => {
  it("test_net_worth_total_equals_the_hardcoded_sum_when_mixed_signs", () => {
    // Regression: the Home net-worth card must total accounts exactly as the accounts registry's group-net
    // header does — so tapping through never shows a different number. 1200.50 + 8000 + (-450.25) = 8750.25.
    const items = [{ balanceValue: 1200.5 }, { balanceValue: 8000 }, { balanceValue: -450.25 }];
    assert.strictEqual(sumBalances(items), 8750.25);
  });

  it("test_net_worth_total_is_zero_when_no_accounts", () => {
    // Negative (empty ledger): net worth over no accounts is 0, not NaN — the empty-state glance is "$0".
    assert.strictEqual(sumBalances([]), 0);
  });
});

describe("openInboxQuestionCount", () => {
  it("test_inbox_count_counts_only_anomaly_items_as_one_question_each", () => {
    // Regression: the Home inbox count is inboxQuestions(items.filter(isAnomaly)).length — non-anomaly rows
    // must not inflate it. Two distinct-merchant anomalies + one confident row → 2 questions.
    const items = [
      anomalyItem({ isAnomaly: true, merchant_key: "m-a" }),
      anomalyItem({ isAnomaly: true, merchant_key: "m-b" }),
      anomalyItem({ isAnomaly: false, merchant_key: "m-c" }),
    ];
    assert.strictEqual(openInboxQuestionCount(items), 2);
  });

  it("test_no_anomalies_means_nothing_to_sort", () => {
    const items = [anomalyItem({ isAnomaly: false }), anomalyItem({ isAnomaly: false })];
    assert.strictEqual(openInboxQuestionCount(items), 0);
  });
});


describe("cashTotal", () => {
  it("counts checking, savings and cash, not cards or investments", () => {
    const accounts = [
      { type: "checking", balanceValue: 1000 },
      { type: "savings", balanceValue: 500 },
      { type: "credit_card", balanceValue: -300 },
      { type: "investment", balanceValue: 9000 },
    ];
    assert.strictEqual(cashTotal(accounts), 1500);
  });
});

describe("wealthSplit", () => {
  it("splits net worth into cash, invested and owed, owed as a positive number", () => {
    const split = wealthSplit([
      { type: "checking", balanceValue: 1000 },
      { type: "savings", balanceValue: 500 },
      { type: "investment", balanceValue: 2000 },
      { type: "stock_plan", balanceValue: 300 },
      { type: "credit_card", balanceValue: -400 },
      { type: "loan", balanceValue: -100 },
      { type: "other", balanceValue: 50 },
    ]);
    assert.deepStrictEqual(split, { net: 3350, cash: 1500, invested: 2300, owed: 500 });
  });
});
