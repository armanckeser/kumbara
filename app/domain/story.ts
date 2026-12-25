// Stories (Pitch 50): an agent-written data story built from live, linked blocks.
//
// This module is the CONTRACT shared by server and browser (R8): the story spec an agent writes (groups,
// frames, blocks, sources), the stored row, and the computed data each block renders. Every number is
// computed on the server from the same budget lines the Budget page sums (server/features/stories); the
// browser only renders `StoryView` (R2). Colors are not part of the spec: a block names what to `focus`,
// and the renderer paints that in the one accent and the rest gray (Storytelling with Data).

import { Schema } from "effect";

// ---------- story groups: slices that only make sense inside one story ----------

/** One rule set. Every present field must match (AND); an empty rule matches everything (the catch-all). */
export const GroupRule = Schema.Struct({
  amount_min: Schema.optionalKey(Schema.Number),
  amount_max: Schema.optionalKey(Schema.Number),
  merchant_in: Schema.optionalKey(Schema.Array(Schema.String)),
  merchant_match: Schema.optionalKey(Schema.String),
  category_in: Schema.optionalKey(Schema.Array(Schema.String)),
  account_in: Schema.optionalKey(Schema.Array(Schema.String)),
  person_in: Schema.optionalKey(Schema.Array(Schema.String)),
  /** 0 = Sunday … 6 = Saturday. */
  day_of_week: Schema.optionalKey(Schema.Array(Schema.Number)),
  /** "YYYY-MM-DD..YYYY-MM-DD" ranges, inclusive. */
  dates: Schema.optionalKey(Schema.Array(Schema.String)),
  txn_ids: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type GroupRule = typeof GroupRule.Type;

export const GroupBucket = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  when: GroupRule,
});
export type GroupBucket = typeof GroupBucket.Type;

/** A story group: buckets checked top to bottom, first match wins. */
export const StoryGroup = Schema.Struct({
  label: Schema.String,
  buckets: Schema.Array(GroupBucket),
});
export type StoryGroup = typeof StoryGroup.Type;

// ---------- sources: where a block's numbers come from ----------

export const Measure = Schema.Literals(["spend", "income", "net", "count", "avg_ticket"]);
export type Measure = typeof Measure.Type;

/** Built-in dimensions; any story group name is also a dimension. */
export const BUILTIN_DIMENSIONS = [
  "month",
  "week",
  "day_of_week",
  "category",
  "merchant",
  "bucket",
  "account",
  "person",
] as const;

export const MetricFilter = Schema.Struct({
  category: Schema.optionalKey(Schema.Array(Schema.String)),
  merchant: Schema.optionalKey(Schema.Array(Schema.String)),
  account: Schema.optionalKey(Schema.Array(Schema.String)),
  person: Schema.optionalKey(Schema.Array(Schema.String)),
  bucket: Schema.optionalKey(Schema.Array(Schema.String)),
  amount_min: Schema.optionalKey(Schema.Number),
  amount_max: Schema.optionalKey(Schema.Number),
  /** Story group name -> the bucket keys to keep. */
  groups: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
});
export type MetricFilter = typeof MetricFilter.Type;

/** A window: "YYYY-MM", "YYYY-MM..YYYY-MM", "this_month", "last_month", "last_N_months", "ytd". */
export const MetricSource = Schema.Struct({
  kind: Schema.Literal("metric"),
  measure: Measure,
  window: Schema.String,
  filter: Schema.optionalKey(MetricFilter),
  group_by: Schema.optionalKey(Schema.String),
  /** A second dimension for multi-series marks (stacked bars, several lines). */
  series_by: Schema.optionalKey(Schema.String),
  /** "month": a stat shows the per-month average over the window. */
  per: Schema.optionalKey(Schema.Literal("month")),
  /** A window to compare against (a stat's delta). */
  compare: Schema.optionalKey(Schema.String),
  top: Schema.optionalKey(Schema.Number),
});
export type MetricSource = typeof MetricSource.Type;

/** A read-only SELECT. Columns: key, value, and optionally label, series, txn_id. */
export const SqlSource = Schema.Struct({
  kind: Schema.Literal("sql"),
  query: Schema.String,
});
export type SqlSource = typeof SqlSource.Type;

export const SnapshotRow = Schema.Struct({
  key: Schema.String,
  label: Schema.optionalKey(Schema.String),
  value: Schema.Number,
  series: Schema.optionalKey(Schema.String),
});

/** Values from outside the ledger, with where they came from. */
export const SnapshotSource = Schema.Struct({
  kind: Schema.Literal("snapshot"),
  provenance: Schema.String,
  rows: Schema.Array(SnapshotRow),
});
export type SnapshotSource = typeof SnapshotSource.Type;

export const Source = Schema.Union([MetricSource, SqlSource, SnapshotSource]);
export type Source = typeof Source.Type;

// ---------- blocks: the storytelling techniques ----------

export const Annotation = Schema.Struct({
  /** An x key ("2030-08"), or a span "from..to" of x keys. */
  at: Schema.String,
  text: Schema.String,
  kind: Schema.optionalKey(Schema.Literals(["point", "span", "event"])),
});
export type Annotation = typeof Annotation.Type;

export const ReferenceLine = Schema.Struct({
  value: Schema.Number,
  label: Schema.String,
  /** Which side of the line is good; turns values past it red/green. */
  good: Schema.optionalKey(Schema.Literals(["below", "above"])),
});
export type ReferenceLine = typeof ReferenceLine.Type;

export const ChartMark = Schema.Literals([
  "line",
  "area",
  "bar",
  "bar_sorted",
  "lollipop",
  "stacked_bar",
  "stacked_area",
  "dot",
  "heatmap",
  "slope",
]);
export type ChartMark = typeof ChartMark.Type;

export const ValueFormat = Schema.Literals(["usd", "count", "percent"]);
export type ValueFormat = typeof ValueFormat.Type;

const focus = Schema.optionalKey(Schema.Array(Schema.String));

export const TextBlock = Schema.Struct({ type: Schema.Literal("text"), markdown: Schema.String });

export const StatBlock = Schema.Struct({
  type: Schema.Literal("stat"),
  label: Schema.String,
  source: Source,
  format: Schema.optionalKey(ValueFormat),
  /** Which direction of change is good news. */
  delta_good: Schema.optionalKey(Schema.Literals(["up", "down"])),
  sparkline: Schema.optionalKey(Schema.Literal("month")),
});

export const ChartBlock = Schema.Struct({
  type: Schema.Literal("chart"),
  takeaway: Schema.String,
  mark: ChartMark,
  source: Source,
  focus,
  annotations: Schema.optionalKey(Schema.Array(Annotation)),
  reference_lines: Schema.optionalKey(Schema.Array(ReferenceLine)),
  format: Schema.optionalKey(ValueFormat),
});

export const CompareBlock = Schema.Struct({
  type: Schema.Literal("compare"),
  takeaway: Schema.String,
  source: MetricSource,
  /** Windows to compare, e.g. "2030-01..2030-03" and "2030-07..2030-11". Values are per-month averages. */
  from: Schema.String,
  to: Schema.String,
  from_label: Schema.optionalKey(Schema.String),
  to_label: Schema.optionalKey(Schema.String),
  focus,
});

export const BreakdownBlock = Schema.Struct({
  type: Schema.Literal("breakdown"),
  takeaway: Schema.String,
  mark: Schema.Literals(["stacked_bar", "waffle", "treemap", "pie"]),
  source: Source,
  focus,
});

export const RankingBlock = Schema.Struct({
  type: Schema.Literal("ranking"),
  takeaway: Schema.String,
  mark: Schema.optionalKey(Schema.Literals(["bar_sorted", "lollipop"])),
  source: Source,
  top: Schema.optionalKey(Schema.Number),
  focus,
});

export const DistributionBlock = Schema.Struct({
  type: Schema.Literal("distribution"),
  takeaway: Schema.String,
  source: MetricSource,
  /** A story group whose buckets color and split the dots. */
  group: Schema.optionalKey(Schema.String),
  focus,
});

export const CalendarBlock = Schema.Struct({
  type: Schema.Literal("calendar"),
  takeaway: Schema.String,
  source: MetricSource,
  cell: Schema.optionalKey(Schema.Literals(["amount", "count"])),
});

export const FlowBlock = Schema.Struct({
  type: Schema.Literal("flow"),
  takeaway: Schema.String,
  source: MetricSource,
  /** Dimensions from left to right, e.g. ["bucket", "category"]. */
  levels: Schema.Array(Schema.String),
  focus,
});

export const ScenarioBlock = Schema.Struct({
  type: Schema.Literal("scenario"),
  label: Schema.String,
  source: MetricSource,
  /**
   * cap: what a monthly cap of `value` would save per year (months over the cap, annualized).
   * cut_pct: what cutting `value` percent saves per year.
   * swap_cost: what replacing each purchase with one costing `value` saves per year.
   */
  formula: Schema.Literals(["cap", "cut_pct", "swap_cost"]),
  value: Schema.Number,
});

export const EvidenceBlock = Schema.Struct({
  type: Schema.Literal("evidence"),
  source: MetricSource,
  sort: Schema.optionalKey(Schema.Literals(["amount", "date"])),
  limit: Schema.optionalKey(Schema.Number),
});

export const CalloutBlock = Schema.Struct({
  type: Schema.Literal("callout"),
  tone: Schema.optionalKey(Schema.Literals(["note", "win", "warn"])),
  markdown: Schema.String,
  action: Schema.optionalKey(Schema.Struct({ label: Schema.String, href: Schema.String })),
});

export const Block = Schema.Union([
  TextBlock,
  StatBlock,
  ChartBlock,
  CompareBlock,
  BreakdownBlock,
  RankingBlock,
  DistributionBlock,
  CalendarBlock,
  FlowBlock,
  ScenarioBlock,
  EvidenceBlock,
  CalloutBlock,
]);
export type Block = typeof Block.Type;
export type BlockType = Block["type"];

export const Frame = Schema.Struct({
  headline: Schema.String,
  blocks: Schema.Array(Block),
});
export type Frame = typeof Frame.Type;

export const DataMode = Schema.Literals(["live", "frozen"]);
export type DataMode = typeof DataMode.Type;

export const StoryState = Schema.Literals(["draft", "published", "archived"]);
export type StoryState = typeof StoryState.Type;

/** What an agent (or the user) writes. */
export const StorySpec = Schema.Struct({
  title: Schema.String,
  dek: Schema.optionalKey(Schema.String),
  data_mode: Schema.optionalKey(DataMode),
  groups: Schema.optionalKey(Schema.Record(Schema.String, StoryGroup)),
  frames: Schema.Array(Frame),
});
export type StorySpec = typeof StorySpec.Type;

// ---------- the stored row, as Electric streams it ----------

export class StoryRow extends Schema.Class<StoryRow>("kumbara/StoryRow")({
  id: Schema.String,
  title: Schema.String,
  dek: Schema.NullOr(Schema.String),
  author: Schema.Literals(["agent", "user"]),
  state: StoryState,
  data_mode: DataMode,
  spec: Schema.Unknown,
  created_at: Schema.String,
  updated_at: Schema.String,
  published_at: Schema.NullOr(Schema.String),
}) {}

// ---------- computed data, what the browser renders ----------

/** One value. `drill` names the rows behind it: GET /api/stories/:id/rows?frame=&block=&key=&series=. */
export interface Datum {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly series?: string;
  readonly drill: boolean;
}

export interface TxnRef {
  readonly txn_id: string;
  readonly date: string;
  readonly payee: string;
  readonly amount: number;
  readonly category: string | null;
  readonly group?: string;
}

export type BlockData =
  | { readonly type: "none" }
  | { readonly type: "stat"; readonly value: number; readonly compare: number | null; readonly sparkline: ReadonlyArray<Datum> }
  | { readonly type: "series"; readonly data: ReadonlyArray<Datum>; readonly x: ReadonlyArray<{ key: string; label: string }>; readonly series: ReadonlyArray<{ key: string; label: string }> }
  | { readonly type: "compare"; readonly rows: ReadonlyArray<{ key: string; label: string; from: number; to: number }> }
  | { readonly type: "dots"; readonly dots: ReadonlyArray<TxnRef>; readonly groups: ReadonlyArray<{ key: string; label: string; total: number; count: number }> }
  | { readonly type: "calendar"; readonly cells: ReadonlyArray<{ date: string; value: number }> }
  | { readonly type: "flow"; readonly nodes: ReadonlyArray<{ id: string; label: string; level: number; value: number }>; readonly links: ReadonlyArray<{ source: string; target: string; value: number }> }
  | { readonly type: "scenario"; readonly per_year: number; readonly basis: string }
  | { readonly type: "rows"; readonly rows: ReadonlyArray<TxnRef>; readonly total_count: number };

export interface LintIssue {
  readonly frame: number;
  readonly block: number | null;
  readonly rule: string;
  readonly message: string;
}

export interface RenderedBlock {
  readonly block: Block;
  readonly data: BlockData;
  /** "Kumbara ledger", or a snapshot's provenance. */
  readonly source_note: string | null;
  readonly error: string | null;
}

export interface StoryView {
  readonly id: string | null;
  readonly title: string;
  readonly dek: string | null;
  readonly state: StoryState;
  readonly data_mode: DataMode;
  readonly as_of: string;
  readonly frames: ReadonlyArray<{ readonly headline: string; readonly blocks: ReadonlyArray<RenderedBlock> }>;
  readonly lint: ReadonlyArray<LintIssue>;
}

// ---------- links ----------

export interface ResolvedLink {
  readonly to: "/transactions" | "/budget" | "/bills" | "/stories" | "/accounts";
  readonly search: Readonly<Record<string, string>>;
}

/** Map a kumbara:// link to an app route. Pure routing, no data: unknown forms resolve to null. */
export const resolveStoryLink = (href: string): ResolvedLink | null => {
  const match = /^kumbara:\/\/([a-z]+)(?:\/([^?#]*))?(?:\?([^#]*))?/.exec(href);
  if (match === null) return null;
  const [, kind, rawId, rawQuery] = match;
  const id = rawId === undefined ? "" : decodeURIComponent(rawId);
  const query = new URLSearchParams(rawQuery ?? "");
  // The transactions page filters dates as YYYYMMDD numbers.
  const dateBounds: Record<string, string> = {};
  const from = query.get("from");
  const to = query.get("to");
  if (from !== null && /^\d{4}-\d{2}-\d{2}$/.test(from)) dateBounds.dateMin = from.replaceAll("-", "");
  if (to !== null && /^\d{4}-\d{2}-\d{2}$/.test(to)) dateBounds.dateMax = to.replaceAll("-", "");
  switch (kind) {
    case "merchant":
      return id === "" ? null : { to: "/transactions", search: { merchant: id, ...dateBounds } };
    case "category":
      return id === "" ? null : { to: "/transactions", search: { category: id, ...dateBounds } };
    case "txn":
      return id === "" ? null : { to: "/transactions", search: { selected: id } };
    case "budget":
      return { to: "/budget", search: id === "" ? {} : { month: id } };
    case "recurring":
      return { to: "/bills", search: {} };
    case "accounts":
      return id === "" ? { to: "/accounts", search: {} } : { to: "/transactions", search: { account: id } };
    case "story":
      return id === "" ? { to: "/stories", search: {} } : { to: "/stories", search: { id } };
    default:
      return null;
  }
};
