// Regression tests for the pure story engine (Pitch 50). Invented ledger, round figures (R10). Each test names
// the failure it guards: a story that disagrees with the ledger, a drill that shows the wrong rows, a group
// that loses money, or lint that lets a broken story through.

import { assert, describe, it } from "@effect/vitest";
import type { StorySpec } from "../../../domain/story";
import { resolveStoryLink } from "../../../domain/story";
import {
  drillRows,
  lintStory,
  monthsNeeded,
  OTHER,
  renderStory,
  resolveWindow,
  validateSpec,
  type EngineContext,
  type LineFact,
} from "./engine";

const TODAY = "2030-04-15";

let next = 0;
const line = (date: string, amount: number, payee: string, extra: Partial<LineFact> = {}): LineFact => ({
  txn_id: `t${++next}`,
  date,
  amount,
  level: "spend",
  bucket: "wants",
  category_id: "cat-dining",
  category_name: "Dining",
  merchant_key: payee.toLowerCase().replaceAll(" ", "-"),
  payee,
  account_id: "acc-1",
  account_name: "Card A",
  person_id: null,
  person_name: null,
  ...extra,
});

// Jan: 3 dinners. Feb: 1 dinner + groceries. Mar: 2 dinners + a paycheck. Apr (this month): 1 coffee.
const LINES: LineFact[] = [
  line("2030-01-05", -20, "Taco Place"), // Saturday
  line("2030-01-10", -60, "Bistro One"),
  line("2030-01-20", -120, "Steak House"),
  line("2030-02-14", -100, "Bistro One"),
  line("2030-02-03", -200, "Market", { bucket: "needs", category_id: "cat-groc", category_name: "Groceries" }),
  line("2030-03-02", -40, "Taco Place"),
  line("2030-03-09", -80, "Bistro One"),
  line("2030-03-01", 3000, "Employer", { level: "income", bucket: null, category_id: "cat-pay", category_name: "Paycheck" }),
  line("2030-04-02", -5, "Coffee Cart"),
];

const ctx = (overrides: Partial<EngineContext> = {}): EngineContext => ({
  today: TODAY,
  lines: LINES,
  sqlRows: new Map(),
  known: { categoryIds: new Set(["cat-dining"]), merchantKeys: new Set(["bistro-one"]), txnIds: new Set(), storyIds: new Set() },
  ...overrides,
});

const SIZE_GROUP = {
  size: {
    label: "Dinner size",
    buckets: [
      { key: "quick", label: "Quick bite", when: { amount_max: 50 } },
      { key: "casual", label: "Casual", when: { amount_min: 50, amount_max: 100 } },
      { key: "big", label: "Big night", when: { amount_min: 100 } },
    ],
  },
};

const one = (spec: StorySpec, context = ctx()) => renderStory(spec, context)[0].blocks[0];

describe("resolveWindow", () => {
  it("last_3_months is the three COMPLETE months, so a half-finished month never drags an average down", () => {
    const window = resolveWindow("last_3_months", TODAY);
    assert.deepStrictEqual(window, { months: ["2030-01", "2030-02", "2030-03"], from: "2030-01-01", to: "2030-03-31" });
  });

  it("explains a bad window instead of guessing", () => {
    assert.isString(resolveWindow("last quarter", TODAY));
    assert.isString(resolveWindow("2030-05..2030-02", TODAY));
  });
});

describe("validateSpec", () => {
  it("refuses an unknown dimension and lists the valid ones, so an agent fixes it in one round", () => {
    const errors = validateSpec(
      { title: "T", frames: [{ headline: "Dining went up a lot", blocks: [{ type: "ranking", takeaway: "Bistro leads the list", source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "vibe" } }] }] },
      TODAY,
    );
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].path, "frames[0].blocks[0].source.group_by");
    assert.include(errors[0].message, "merchant");
  });

  it("refuses a line chart over categories (lines imply order)", () => {
    const errors = validateSpec(
      { title: "T", frames: [{ headline: "Dining is the top cost", blocks: [{ type: "chart", takeaway: "Dining is the top cost", mark: "line", source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "category" } }] }] },
      TODAY,
    );
    assert.deepStrictEqual(errors.map((error) => error.path), ["frames[0].blocks[0].mark"]);
  });

  it("refuses a sql source that is more than one SELECT", () => {
    const errors = validateSpec(
      { title: "T", frames: [{ headline: "A custom query here", blocks: [{ type: "stat", label: "x", source: { kind: "sql", query: "DELETE FROM story; SELECT 1" } }] }] },
      TODAY,
    );
    assert.strictEqual(errors[0].path, "frames[0].blocks[0].source.query");
  });
});

describe("renderStory", () => {
  it("a per-month stat averages over the window and compares against another window", () => {
    const block = one({
      title: "T",
      frames: [{ headline: "Dining averaged a lot", blocks: [{ type: "stat", label: "Dining a month", source: { kind: "metric", measure: "spend", window: "2030-02..2030-03", per: "month", compare: "2030-01", filter: { category: ["Dining"] } } }] }],
    });
    // Feb+Mar dining = 100 + 120 = 220 over 2 months; Jan = 200.
    assert.deepStrictEqual(block.data, { type: "stat", value: 110, compare: 200, sparkline: [] });
  });

  it("a story group buckets every purchase, and the buckets add up to the total", () => {
    const block = one({
      title: "T",
      groups: SIZE_GROUP,
      frames: [{ headline: "Big nights cost the most", blocks: [{ type: "ranking", takeaway: "Big nights cost the most", source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "size", filter: { category: ["Dining"] } } }] }],
    });
    assert.strictEqual(block.data.type, "series");
    if (block.data.type !== "series") return;
    // quick: 20 + 40; casual: 60 + 80; big: 120 + 100.
    assert.deepStrictEqual(block.data.data.map((d) => [d.key, d.value]), [["quick", 60], ["casual", 140], ["big", 220]]);
  });

  it("a month chart zero-fills empty months, so a gap reads as zero rather than vanishing", () => {
    const block = one({
      title: "T",
      frames: [{ headline: "Groceries came in one month", blocks: [{ type: "chart", takeaway: "Groceries came in one month", mark: "bar", source: { kind: "metric", measure: "spend", window: "last_3_months", filter: { category: ["Groceries"] } } }] }],
    });
    if (block.data.type !== "series") return assert.fail("expected series");
    assert.deepStrictEqual(block.data.data.map((d) => d.value), [0, 200, 0]);
    assert.deepStrictEqual(block.data.data.map((d) => d.drill), [false, true, false]);
  });

  it("top N folds the rest into Other so the chart still sums to the total", () => {
    const block = one({
      title: "T",
      frames: [{ headline: "Bistro One is the top place", blocks: [{ type: "ranking", takeaway: "Bistro One is the top place", top: 1, source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "merchant", filter: { category: ["Dining"] } } }] }],
    });
    if (block.data.type !== "series") return assert.fail("expected series");
    assert.deepStrictEqual(block.data.data.map((d) => [d.key, d.value]), [["bistro-one", 240], [OTHER, 180]]);
  });

  it("a cap scenario counts only the money over the cap, annualized", () => {
    const block = one({
      title: "T",
      frames: [{ headline: "A cap would save money", blocks: [{ type: "scenario", label: "Cap dining at 150", formula: "cap", value: 150, source: { kind: "metric", measure: "spend", window: "last_3_months", filter: { category: ["Dining"] } } }] }],
    });
    // Jan 200 is 50 over; Feb 100 and Mar 120 are under. 50 / 3 months * 12 = 200.
    assert.strictEqual(block.data.type === "scenario" ? block.data.per_year : null, 200);
  });

  it("a broken sql source becomes a block error, not a crashed story", () => {
    const block = one(
      { title: "T", frames: [{ headline: "A custom query here", blocks: [{ type: "chart", takeaway: "Custom rows from a query", mark: "bar", source: { kind: "sql", query: "SELECT 1" } }] }] },
      ctx({ sqlRows: new Map([["0.0", "The query failed: column missing"]]) }),
    );
    assert.strictEqual(block.error, "The query failed: column missing");
  });
});

describe("drillRows", () => {
  it("returns exactly the purchases behind one bar, newest first", () => {
    const spec: StorySpec = {
      title: "T",
      groups: SIZE_GROUP,
      frames: [{ headline: "Big nights cost the most", blocks: [{ type: "ranking", takeaway: "Big nights cost the most", source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "size", filter: { category: ["Dining"] } } }] }],
    };
    const rows = drillRows(spec, ctx(), 0, 0, "big", null);
    assert.deepStrictEqual(rows.map((row) => [row.date, row.payee]), [["2030-02-14", "Bistro One"], ["2030-01-20", "Steak House"]]);
  });

  it("a compare drills into the window the reader touched", () => {
    const spec: StorySpec = {
      title: "T",
      frames: [{ headline: "Dining fell after January", blocks: [{ type: "compare", takeaway: "Dining fell after January", from: "2030-01", to: "2030-03", source: { kind: "metric", measure: "spend", window: "2030-01", filter: { category: ["Dining"] } } }] }],
    };
    assert.deepStrictEqual(drillRows(spec, ctx(), 0, 0, "all", "to").map((row) => row.payee), ["Bistro One", "Taco Place"]);
  });

  it("returns every purchase, however many there are", () => {
    const lines = Array.from({ length: 450 }, () => line("2030-03-05", -10, "Coffee Cart"));
    const spec: StorySpec = {
      title: "T",
      frames: [{ headline: "Coffee is a daily habit", blocks: [{ type: "stat", label: "Coffee", source: { kind: "metric", measure: "spend", window: "2030-03" } }] }],
    };
    assert.strictEqual(drillRows(spec, ctx({ lines }), 0, 0, null, null).length, 450);
  });

  it("a compare's top N names the same rows on both sides, and drops rows that are empty on both", () => {
    const lines = [
      line("2030-01-05", -100, "Market"),
      line("2030-01-06", -50, "Corner Shop"),
      line("2030-01-07", -40, "Bakery"),
      line("2030-03-05", -100, "Market"),
      line("2030-03-06", -10, "Corner Shop"),
      line("2030-03-07", -60, "Bakery"),
    ];
    const compare = (group_by: string, top?: number): StorySpec => ({
      title: "T",
      groups: { size: { label: "Size", buckets: [{ key: "small", label: "Small", when: {} }, { key: "never", label: "Never", when: {} }] } },
      frames: [{ headline: "Bakery grew since January", blocks: [{ type: "compare", takeaway: "Bakery grew since January", from: "2030-01", to: "2030-03", source: { kind: "metric", measure: "spend", window: "2030-01", group_by, ...(top === undefined ? {} : { top }) } }] }],
    });
    const spec = compare("merchant", 2);
    assert.deepStrictEqual(one(spec, ctx({ lines })).data, {
      type: "compare",
      rows: [
        { key: "market", label: "Market", from: 100, to: 100 },
        { key: "bakery", label: "Bakery", from: 40, to: 60 },
        { key: OTHER, label: "Other", from: 50, to: 10 },
      ],
    });
    assert.deepStrictEqual(drillRows(spec, ctx({ lines }), 0, 0, OTHER, "from").map((row) => row.payee), ["Corner Shop"]);
    assert.deepStrictEqual(one(compare("size"), ctx({ lines })).data, { type: "compare", rows: [{ key: "small", label: "Small", from: 190, to: 170 }] });
  });
});

describe("lintStory", () => {
  const lint = (spec: StorySpec) => {
    const context = ctx();
    return lintStory(spec, renderStory(spec, context), context).map((issue) => issue.rule);
  };

  it("flags prose whose dollar figure no number in the frame supports", () => {
    const spec: StorySpec = {
      title: "T",
      frames: [{ headline: "Dining cost $900 a month", blocks: [{ type: "stat", label: "Dining a month", source: { kind: "metric", measure: "spend", window: "last_3_months", per: "month", filter: { category: ["Dining"] } } }] }],
    };
    assert.include(lint(spec), "prose-vs-data");
  });

  it("accepts a rounded figure a writer would use ($140 for 140)", () => {
    const spec: StorySpec = {
      title: "T",
      frames: [{ headline: "Dining cost about $140 a month", blocks: [{ type: "stat", label: "Dining a month", source: { kind: "metric", measure: "spend", window: "last_3_months", per: "month", filter: { category: ["Dining"] } } }] }],
    };
    assert.notInclude(lint(spec), "prose-vs-data");
  });

  it("flags a topic title, a crowded frame, a broken link and a focus key not in the data", () => {
    const stat = { type: "stat" as const, label: "x", source: { kind: "metric" as const, measure: "spend" as const, window: "this_month" } };
    const spec: StorySpec = {
      title: "T",
      frames: [{
        headline: "Dining",
        blocks: [
          stat,
          stat,
          { type: "text", markdown: "See [the place](kumbara://merchant/nowhere)." },
          { type: "ranking", takeaway: "Bistro One leads dining", focus: ["nowhere"], source: { kind: "metric", measure: "spend", window: "last_3_months", group_by: "merchant" } },
        ],
      }],
    };
    const rules = lint(spec);
    for (const rule of ["say-the-point", "split-frame", "broken-link", "focus-missing"]) assert.include(rules, rule);
  });
});

describe("monthsNeeded and links", () => {
  it("fetches one span covering every window in the story", () => {
    const spec: StorySpec = {
      title: "T",
      frames: [{ headline: "Two windows in one", blocks: [{ type: "compare", takeaway: "Dining fell after January", from: "2029-11", to: "2030-03", source: { kind: "metric", measure: "spend", window: "this_month" } }] }],
    };
    assert.deepStrictEqual(monthsNeeded(spec, TODAY), { from: "2029-11", to: "2030-04" });
  });

  it("maps a merchant link with dates to the transactions page's YYYYMMDD filters", () => {
    assert.deepStrictEqual(resolveStoryLink("kumbara://merchant/bistro-one?from=2030-01-01&to=2030-03-31"), {
      to: "/transactions",
      search: { merchant: "bistro-one", dateMin: "20300101", dateMax: "20300331" },
    });
    assert.isNull(resolveStoryLink("https://example.com"));
  });
});
