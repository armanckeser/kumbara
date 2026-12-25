import { describe, expect, it } from "vitest";
import type { RecurringSeries } from "../../lib/collections";
import { buildSections } from "./sections";
import { monthOfBills, upcomingCharges } from "./upcoming";

const TODAY = "2026-07-05";

const row = (overrides: Partial<RecurringSeries>): RecurringSeries => ({
  id: crypto.randomUUID(),
  merchant_key: "greendale streaming",
  variant: "all",
  flow: "out",
  cadence: "monthly",
  period_days: "30.4",
  amount_variability: "fixed",
  confidence: "high",
  med_amount: "10.00",
  last_amount: "10.00",
  txn_count: "8",
  first_seen: "2025-11-15",
  last_seen: "2026-06-15",
  next_expected: "2026-07-15",
  regularity: "1.000",
  visibility: "shown",
  lineage_id: null,
  detected_at: "2026-07-05 03:00:00+00",
  created_at: "2026-07-05 03:00:00+00",
  updated_at: "2026-07-05 03:00:00+00",
  ...overrides,
});

const sectionsOf = (rows: RecurringSeries[]) => buildSections(rows, new Map(), TODAY, new Map());

describe("upcomingCharges", () => {
  it("repeats a weekly charge on every date in the window", () => {
    const sections = sectionsOf([
      row({ merchant_key: "gym", cadence: "weekly", period_days: "7", last_seen: "2026-07-01", next_expected: "2026-07-08" }),
    ]);
    expect(upcomingCharges(sections, TODAY, "2026-07-31").map((charge) => charge.date)).toEqual([
      "2026-07-08",
      "2026-07-15",
      "2026-07-22",
      "2026-07-29",
    ]);
  });

  it("keeps a late charge as due today instead of dropping it", () => {
    const sections = sectionsOf([row({ next_expected: "2026-07-02" })]);
    expect(upcomingCharges(sections, TODAY, "2026-07-10").map((charge) => charge.date)).toEqual(["2026-07-05"]);
  });

  it("leaves out income and muted series", () => {
    const sections = sectionsOf([row({ flow: "in", merchant_key: "payroll" }), row({ visibility: "muted" })]);
    expect(upcomingCharges(sections, TODAY, "2026-07-31")).toEqual([]);
  });
});

describe("monthOfBills", () => {
  it("splits the month into what was paid and what is still due", () => {
    const sections = sectionsOf([
      row({ merchant_key: "a", last_seen: "2026-07-01", last_amount: "40.00", next_expected: "2026-08-01" }),
      row({ merchant_key: "b", med_amount: "15.00", next_expected: "2026-07-20" }),
    ]);
    expect(monthOfBills(sections, TODAY)).toEqual({ left: 15, leftCount: 1, paid: 40 });
  });
});
