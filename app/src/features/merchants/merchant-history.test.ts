import { describe, expect, it } from "vitest";
import type { Transaction } from "@/lib/collections";
import { merchantHistory } from "./merchant-history";

let next = 0;
const row = (overrides: Partial<Transaction>): Transaction => ({
  id: `t${next++}`,
  account_id: "a1",
  sfin_id: null,
  status: "posted",
  superseded_by: null,
  posted_at: null,
  transacted_at: "2026-03-10",
  amount: "-10.00",
  description_raw: "COFFEE",
  bridge_payee: null,
  imported_payee: null,
  payee: "Coffee Shop",
  note: null,
  merchant_key: "coffee",
  merchant_id: null,
  category_id: null,
  person_id: null,
  categorized_by: null,
  confidence: null,
  exclusion: "included",
  import_hash: "h",
  first_seen_at: "2026-03-10",
  created_at: "2026-03-10",
  updated_at: "2026-03-10",
  ...overrides,
});

describe("merchantHistory", () => {
  it("sums twelve months ending this month, a refund taking money back", () => {
    const history = merchantHistory(
      [
        row({ transacted_at: "2026-03-10", amount: "-10.00" }),
        row({ transacted_at: "2026-03-12", amount: "4.00" }),
        row({ transacted_at: "2025-04-01", amount: "-20.00" }),
        row({ transacted_at: "2025-03-31", amount: "-99.00" }),
      ],
      "coffee",
      "2026-03",
    );
    expect(history.months).toHaveLength(12);
    expect(history.months[0]).toEqual({ month: "2025-04", spent: 20 });
    expect(history.months[11]).toEqual({ month: "2026-03", spent: 6 });
    expect(history.yearSpent).toBe(26);
    expect(history.yearCount).toBe(3);
    expect(history.charges.map((charge) => charge.transacted_at)).toEqual([
      "2026-03-12",
      "2026-03-10",
      "2025-04-01",
      "2025-03-31",
    ]);
  });

  it("leaves out other merchants, voided and replaced rows, and transfers", () => {
    const history = merchantHistory(
      [
        row({ merchant_key: "other" }),
        row({ status: "void" }),
        row({ superseded_by: "t99" }),
        row({ exclusion: "excluded" }),
      ],
      "coffee",
      "2026-03",
    );
    expect(history.charges).toEqual([]);
    expect(history.yearSpent).toBe(0);
  });
});
