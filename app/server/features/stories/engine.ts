// The story engine: pure. It turns a StorySpec plus the ledger's budget lines into rendered blocks, lint
// and drill-down rows. The store (stories-store.ts) only fetches: budget lines from BudgetStore (the same
// attribution the Budget page sums, so a story never disagrees with the board), names, and any `sql`
// source rows. Every decision about what a number is lives here, once (R2).

import {
  BUILTIN_DIMENSIONS,
  resolveStoryLink,
  type Block,
  type BlockData,
  type Datum,
  type GroupRule,
  type LintIssue,
  type Measure,
  type MetricFilter,
  type MetricSource,
  type RenderedBlock,
  type Source,
  type StoryGroup,
  type StorySpec,
  type TxnRef,
} from "../../../domain/story";

/** One attributed slice of money, as the budget computes it, plus what a story slices on. */
export interface LineFact {
  readonly txn_id: string;
  /** YYYY-MM-DD */
  readonly date: string;
  /** Signed as money moved: spending is negative. */
  readonly amount: number;
  readonly level: string;
  readonly bucket: string | null;
  readonly category_id: string | null;
  readonly category_name: string | null;
  readonly merchant_key: string | null;
  readonly payee: string;
  readonly account_id: string;
  readonly account_name: string;
  readonly person_id: string | null;
  readonly person_name: string | null;
}

/** A row returned by a `sql` source. */
export interface SqlRow {
  readonly key: string;
  readonly value: number;
  readonly label?: string;
  readonly series?: string;
}

export interface EngineContext {
  /** YYYY-MM-DD */
  readonly today: string;
  readonly lines: ReadonlyArray<LineFact>;
  /** Rows per `sql` source, keyed by "frame.block". */
  readonly sqlRows: ReadonlyMap<string, ReadonlyArray<SqlRow> | string>;
  readonly known: {
    readonly categoryIds: ReadonlySet<string>;
    readonly merchantKeys: ReadonlySet<string>;
    readonly txnIds: ReadonlySet<string>;
    readonly storyIds: ReadonlySet<string>;
  };
}

export interface SpecError {
  readonly path: string;
  readonly message: string;
}

// ---------- windows ----------

export interface Window {
  readonly months: ReadonlyArray<string>;
  /** Inclusive YYYY-MM-DD bounds. */
  readonly from: string;
  readonly to: string;
}

const MONTH = /^\d{4}-\d{2}$/;
const MAX_WINDOW_MONTHS = 36;

export const shiftMonth = (month: string, delta: number): string => {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

const lastDay = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

const monthsBetween = (from: string, to: string): string[] => {
  const months: string[] = [];
  for (let month = from; month <= to && months.length <= MAX_WINDOW_MONTHS; month = shiftMonth(month, 1)) {
    months.push(month);
  }
  return months;
};

/** Resolve a window expression, or explain why it is not one. */
export const resolveWindow = (expression: string, today: string): Window | string => {
  const current = today.slice(0, 7);
  let from: string;
  let to: string;
  const lastN = /^last_(\d{1,2})_months$/.exec(expression);
  if (expression === "this_month") [from, to] = [current, current];
  else if (expression === "last_month") [from, to] = [shiftMonth(current, -1), shiftMonth(current, -1)];
  else if (expression === "ytd") [from, to] = [`${current.slice(0, 4)}-01`, current];
  else if (lastN !== null) {
    // The last N COMPLETE months: a half-finished month would drag every average down.
    const count = Number(lastN[1]);
    if (count < 1) return `"${expression}" needs at least one month`;
    [from, to] = [shiftMonth(current, -count), shiftMonth(current, -1)];
  } else if (MONTH.test(expression)) [from, to] = [expression, expression];
  else {
    const range = /^(\d{4}-\d{2})\.\.(\d{4}-\d{2})$/.exec(expression);
    if (range === null) {
      return `"${expression}" is not a window. Use YYYY-MM, YYYY-MM..YYYY-MM, this_month, last_month, last_N_months or ytd`;
    }
    [from, to] = [range[1], range[2]];
  }
  if (from > to) return `"${expression}" ends before it starts`;
  const months = monthsBetween(from, to);
  if (months.length > MAX_WINDOW_MONTHS) return `"${expression}" is longer than ${MAX_WINDOW_MONTHS} months`;
  return { months, from: `${from}-01`, to: lastDay(to) };
};

// ---------- measures, filters, groups ----------

const SPEND_LEVELS = new Set(["spend", "uncategorized"]);
const NET_LEVELS = new Set(["income", "spend", "uncategorized", "taxes"]);

const inMeasure = (measure: Measure, line: LineFact): boolean =>
  measure === "income" ? line.level === "income" : measure === "net" ? NET_LEVELS.has(line.level) : SPEND_LEVELS.has(line.level);

/** Spending reads positive; income and net read as money moved. */
const lineValue = (measure: Measure, line: LineFact): number =>
  measure === "income" || measure === "net" ? line.amount : -line.amount;

export const aggregate = (measure: Measure, lines: ReadonlyArray<LineFact>): number => {
  if (measure === "count") return new Set(lines.map((line) => line.txn_id)).size;
  const total = lines.reduce((sum, line) => sum + lineValue(measure, line), 0);
  if (measure !== "avg_ticket") return total;
  const count = new Set(lines.map((line) => line.txn_id)).size;
  return count === 0 ? 0 : total / count;
};

const lower = (value: string | null): string => (value ?? "").toLowerCase();
const oneOf = (wanted: ReadonlyArray<string>, ...candidates: Array<string | null>): boolean =>
  wanted.some((item) => candidates.some((candidate) => candidate !== null && lower(candidate) === item.toLowerCase()));
const merchantHit = (wanted: ReadonlyArray<string>, line: LineFact): boolean =>
  wanted.some((item) => {
    const needle = item.toLowerCase();
    return lower(line.merchant_key).includes(needle) || lower(line.payee).includes(needle);
  });

const dayOfWeek = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

const inDateRanges = (ranges: ReadonlyArray<string>, date: string): boolean =>
  ranges.some((range) => {
    const [from, to] = range.split("..");
    return date >= from && date <= (to ?? from);
  });

export const ruleMatches = (rule: GroupRule, line: LineFact): boolean => {
  const size = Math.abs(line.amount);
  if (rule.amount_min !== undefined && size < rule.amount_min) return false;
  if (rule.amount_max !== undefined && size >= rule.amount_max) return false;
  if (rule.merchant_in !== undefined && !merchantHit(rule.merchant_in, line)) return false;
  if (rule.merchant_match !== undefined && !new RegExp(rule.merchant_match, "i").test(`${line.payee} ${line.merchant_key ?? ""}`)) {
    return false;
  }
  if (rule.category_in !== undefined && !oneOf(rule.category_in, line.category_id, line.category_name)) return false;
  if (rule.account_in !== undefined && !oneOf(rule.account_in, line.account_id, line.account_name)) return false;
  if (rule.person_in !== undefined && !oneOf(rule.person_in, line.person_id, line.person_name)) return false;
  if (rule.day_of_week !== undefined && !rule.day_of_week.includes(dayOfWeek(line.date))) return false;
  if (rule.dates !== undefined && !inDateRanges(rule.dates, line.date)) return false;
  if (rule.txn_ids !== undefined && !rule.txn_ids.includes(line.txn_id)) return false;
  return true;
};

export const OTHER = "__other__";
/** A "dimension" that puts every line in one bucket, for a compare with no group_by. */
const ALL_DIMENSION = "__whole__";

/** The bucket a line falls in: the first bucket whose rule matches, else Other. */
export const bucketOf = (group: StoryGroup, line: LineFact): string =>
  group.buckets.find((bucket) => ruleMatches(bucket.when, line))?.key ?? OTHER;

const filterLines = (
  lines: ReadonlyArray<LineFact>,
  source: MetricSource,
  window: Window,
  groups: Readonly<Record<string, StoryGroup>>,
): LineFact[] => {
  const filter: MetricFilter = source.filter ?? {};
  return lines.filter((line) => {
    if (line.date < window.from || line.date > window.to) return false;
    if (!inMeasure(source.measure, line)) return false;
    if (filter.category !== undefined && !oneOf(filter.category, line.category_id, line.category_name)) return false;
    if (filter.merchant !== undefined && !merchantHit(filter.merchant, line)) return false;
    if (filter.account !== undefined && !oneOf(filter.account, line.account_id, line.account_name)) return false;
    if (filter.person !== undefined && !oneOf(filter.person, line.person_id, line.person_name)) return false;
    if (filter.bucket !== undefined && !oneOf(filter.bucket, line.bucket ?? "uncategorized")) return false;
    const size = Math.abs(line.amount);
    if (filter.amount_min !== undefined && size < filter.amount_min) return false;
    if (filter.amount_max !== undefined && size >= filter.amount_max) return false;
    for (const [name, keys] of Object.entries(filter.groups ?? {})) {
      const group = groups[name];
      if (group === undefined || !keys.includes(bucketOf(group, line))) return false;
    }
    return true;
  });
};

// ---------- dimensions ----------

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_ORDER = ["1", "2", "3", "4", "5", "6", "0"];

const weekStart = (date: string): string => {
  const day = new Date(`${date}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - offset);
  return day.toISOString().slice(0, 10);
};

const titleCase = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

interface Dimension {
  readonly time: boolean;
  readonly keyOf: (line: LineFact) => string;
  readonly labelOf: (key: string, line: LineFact | undefined) => string;
  /** The full ordered key list for ordered dimensions (zero-filled); null for categorical ones. */
  readonly allKeys: (window: Window) => string[] | null;
}

const dimension = (name: string, groups: Readonly<Record<string, StoryGroup>>, multiYear: boolean): Dimension | null => {
  switch (name) {
    case "month":
      return {
        time: true,
        keyOf: (line) => line.date.slice(0, 7),
        labelOf: (key) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]}${multiYear ? ` ’${key.slice(2, 4)}` : ""}`,
        allKeys: (window) => [...window.months],
      };
    case "week":
      return {
        time: true,
        keyOf: (line) => weekStart(line.date),
        labelOf: (key) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(8, 10))}`,
        allKeys: (window) => {
          const keys: string[] = [];
          for (let week = weekStart(window.from); week <= window.to; ) {
            keys.push(week);
            const next = new Date(`${week}T00:00:00Z`);
            next.setUTCDate(next.getUTCDate() + 7);
            week = next.toISOString().slice(0, 10);
          }
          return keys;
        },
      };
    case "day_of_week":
      return {
        time: true,
        keyOf: (line) => String(dayOfWeek(line.date)),
        labelOf: (key) => DAY_NAMES[Number(key)] ?? key,
        allKeys: () => [...DAY_ORDER],
      };
    case "category":
      return {
        time: false,
        keyOf: (line) => line.category_id ?? "uncategorized",
        labelOf: (key, line) => line?.category_name ?? (key === "uncategorized" ? "Uncategorized" : key),
        allKeys: () => null,
      };
    case "merchant":
      return {
        time: false,
        keyOf: (line) => line.merchant_key ?? line.payee.toLowerCase(),
        labelOf: (key, line) => line?.payee ?? key,
        allKeys: () => null,
      };
    case "bucket":
      return {
        time: false,
        keyOf: (line) => line.bucket ?? "uncategorized",
        labelOf: (key) => titleCase(key),
        allKeys: () => null,
      };
    case "account":
      return { time: false, keyOf: (line) => line.account_id, labelOf: (key, line) => line?.account_name ?? key, allKeys: () => null };
    case "person":
      return {
        time: false,
        keyOf: (line) => line.person_id ?? "shared",
        labelOf: (key, line) => line?.person_name ?? (key === "shared" ? "Shared" : key),
        allKeys: () => null,
      };
    case ALL_DIMENSION:
      return { time: false, keyOf: () => "all", labelOf: () => "All", allKeys: () => ["all"] };
    default: {
      const group = groups[name];
      if (group === undefined) return null;
      return {
        time: false,
        keyOf: (line) => bucketOf(group, line),
        labelOf: (key) => group.buckets.find((bucket) => bucket.key === key)?.label ?? "Other",
        // A group's buckets keep the order the story gave them.
        allKeys: () => [...group.buckets.map((bucket) => bucket.key), OTHER],
      };
    }
  }
};

// ---------- grouping ----------

interface Grouped {
  readonly x: ReadonlyArray<{ key: string; label: string }>;
  readonly series: ReadonlyArray<{ key: string; label: string }>;
  /** "x|series" -> lines */
  readonly cells: ReadonlyMap<string, LineFact[]>;
}

const cellKey = (x: string, series: string): string => `${x}|${series}`;
const ALL = "__all__";

const groupBy = (
  lines: ReadonlyArray<LineFact>,
  measure: Measure,
  window: Window,
  xDim: Dimension,
  seriesDim: Dimension | null,
  top: number | undefined,
): Grouped => {
  const byX = new Map<string, LineFact[]>();
  const sample = new Map<string, LineFact>();
  for (const line of lines) {
    const key = xDim.keyOf(line);
    byX.set(key, [...(byX.get(key) ?? []), line]);
    if (!sample.has(key)) sample.set(key, line);
  }
  let xKeys: string[];
  const ordered = xDim.allKeys(window);
  if (ordered !== null) {
    xKeys = ordered.filter((key) => xDim.time || key !== OTHER || byX.has(OTHER));
  } else {
    xKeys = [...byX.keys()].sort((a, b) => aggregate(measure, byX.get(b) ?? []) - aggregate(measure, byX.get(a) ?? []));
  }
  // Top N keeps the biggest and folds the rest into Other, so the total still adds up.
  if (!xDim.time && top !== undefined && xKeys.length > top) {
    const kept = xKeys.slice(0, top);
    const keptSet = new Set(kept);
    const rest = lines.filter((line) => !keptSet.has(xDim.keyOf(line)));
    for (const key of xKeys.slice(top)) byX.delete(key);
    byX.set(OTHER, [...(byX.get(OTHER) ?? []), ...rest]);
    xKeys = [...kept.filter((key) => key !== OTHER), OTHER];
  }
  const x = xKeys.map((key) => ({ key, label: key === OTHER ? "Other" : xDim.labelOf(key, sample.get(key)) }));

  const cells = new Map<string, LineFact[]>();
  const seriesSample = new Map<string, LineFact>();
  for (const { key } of x) {
    for (const line of byX.get(key) ?? []) {
      const seriesKey = seriesDim === null ? ALL : seriesDim.keyOf(line);
      cells.set(cellKey(key, seriesKey), [...(cells.get(cellKey(key, seriesKey)) ?? []), line]);
      if (!seriesSample.has(seriesKey)) seriesSample.set(seriesKey, line);
    }
  }
  let seriesKeys = seriesDim === null ? [ALL] : (seriesDim.allKeys(window) ?? [...seriesSample.keys()]);
  if (seriesDim !== null) seriesKeys = seriesKeys.filter((key) => seriesSample.has(key));
  const series = seriesKeys.map((key) => ({
    key,
    label: key === ALL ? "" : key === OTHER ? "Other" : (seriesDim?.labelOf(key, seriesSample.get(key)) ?? key),
  }));
  return { x, series, cells };
};

// ---------- validation ----------

const TIME_MARKS = new Set(["line", "area", "stacked_area"]);

interface Validator {
  readonly errors: SpecError[];
  readonly groups: Readonly<Record<string, StoryGroup>>;
  readonly today: string;
}

const isBuiltinDimension = (name: string): boolean => BUILTIN_DIMENSIONS.some((builtin) => builtin === name);

const checkDimension = (v: Validator, path: string, name: string | undefined): void => {
  if (name === undefined) return;
  if (!isBuiltinDimension(name) && v.groups[name] === undefined) {
    v.errors.push({
      path,
      message: `"${name}" is not a dimension. Use ${BUILTIN_DIMENSIONS.join(", ")}, or a story group: ${Object.keys(v.groups).join(", ") || "(none defined)"}`,
    });
  }
};

const checkWindow = (v: Validator, path: string, expression: string | undefined): void => {
  if (expression === undefined) return;
  const window = resolveWindow(expression, v.today);
  if (typeof window === "string") v.errors.push({ path, message: window });
};

const checkSource = (v: Validator, path: string, source: Source): void => {
  if (source.kind === "sql") {
    const query = source.query.trim().replace(/;\s*$/, "");
    if (!/^(select|with)\b/i.test(query) || query.includes(";")) {
      v.errors.push({ path: `${path}.query`, message: "A sql source is one SELECT (or WITH … SELECT), nothing else" });
    }
    return;
  }
  if (source.kind === "snapshot") {
    if (source.provenance.trim() === "") v.errors.push({ path: `${path}.provenance`, message: "Say where these values came from" });
    return;
  }
  checkWindow(v, `${path}.window`, source.window);
  checkWindow(v, `${path}.compare`, source.compare);
  checkDimension(v, `${path}.group_by`, source.group_by);
  checkDimension(v, `${path}.series_by`, source.series_by);
  for (const name of Object.keys(source.filter?.groups ?? {})) {
    if (v.groups[name] === undefined) v.errors.push({ path: `${path}.filter.groups.${name}`, message: `No story group named "${name}"` });
  }
};

/** Hard errors: a spec with any of these is refused. */
export const validateSpec = (spec: StorySpec, today: string): SpecError[] => {
  const groups = spec.groups ?? {};
  const v: Validator = { errors: [], groups, today };
  if (spec.title.trim() === "") v.errors.push({ path: "title", message: "A story needs a title" });
  if (spec.frames.length === 0) v.errors.push({ path: "frames", message: "A story needs at least one frame" });
  for (const [name, group] of Object.entries(groups)) {
    if (isBuiltinDimension(name)) {
      v.errors.push({ path: `groups.${name}`, message: `"${name}" is a built-in dimension; name the group something else` });
    }
    const keys = new Set<string>();
    group.buckets.forEach((bucket, index) => {
      if (keys.has(bucket.key)) v.errors.push({ path: `groups.${name}.buckets[${index}].key`, message: `Duplicate bucket key "${bucket.key}"` });
      keys.add(bucket.key);
      if (bucket.when.merchant_match !== undefined) {
        try {
          new RegExp(bucket.when.merchant_match, "i");
        } catch {
          v.errors.push({ path: `groups.${name}.buckets[${index}].when.merchant_match`, message: "Not a valid regular expression" });
        }
      }
    });
  }
  spec.frames.forEach((frame, f) => {
    frame.blocks.forEach((block, b) => {
      const path = `frames[${f}].blocks[${b}]`;
      if ("source" in block) checkSource(v, `${path}.source`, block.source);
      switch (block.type) {
        case "chart": {
          if (block.source.kind === "metric") {
            const by = block.source.group_by ?? "month";
            const timeDim = by === "month" || by === "week" || by === "day_of_week";
            if (TIME_MARKS.has(block.mark) && !timeDim) {
              v.errors.push({ path: `${path}.mark`, message: `A ${block.mark} needs an ordered x (month, week or day_of_week), not "${by}". Use bar_sorted or lollipop.` });
            }
            if ((block.mark === "stacked_bar" || block.mark === "stacked_area" || block.mark === "heatmap") && block.source.series_by === undefined) {
              v.errors.push({ path: `${path}.source.series_by`, message: `A ${block.mark} needs series_by` });
            }
          }
          break;
        }
        case "compare":
          checkWindow(v, `${path}.from`, block.from);
          checkWindow(v, `${path}.to`, block.to);
          break;
        case "breakdown":
        case "ranking":
          if (block.source.kind === "metric" && block.source.group_by === undefined) {
            v.errors.push({ path: `${path}.source.group_by`, message: `A ${block.type} needs group_by` });
          }
          break;
        case "distribution":
          if (block.group !== undefined && groups[block.group] === undefined) {
            v.errors.push({ path: `${path}.group`, message: `No story group named "${block.group}"` });
          }
          break;
        case "flow":
          if (block.levels.length === 0) v.errors.push({ path: `${path}.levels`, message: "A flow needs at least one level" });
          block.levels.forEach((level, index) => checkDimension(v, `${path}.levels[${index}]`, level));
          break;
        default:
          break;
      }
    });
  });
  return v.errors;
};

// ---------- computing blocks ----------

interface BlockScope {
  readonly spec: StorySpec;
  readonly ctx: EngineContext;
  readonly frame: number;
  readonly block: number;
}

const multiYearOf = (window: Window): boolean => window.from.slice(0, 4) !== window.to.slice(0, 4);

const windowOrThrow = (expression: string, today: string): Window => {
  const window = resolveWindow(expression, today);
  if (typeof window === "string") throw new Error(window);
  return window;
};

const toTxnRef = (line: LineFact, group?: string): TxnRef => ({
  txn_id: line.txn_id,
  date: line.date,
  payee: line.payee,
  amount: line.amount,
  category: line.category_name,
  ...(group === undefined ? {} : { group }),
});

/** Lines merged per transaction: a split purchase is one dot, one row. */
const perTransaction = (lines: ReadonlyArray<LineFact>): LineFact[] => {
  const byTxn = new Map<string, LineFact>();
  for (const line of lines) {
    const seen = byTxn.get(line.txn_id);
    byTxn.set(line.txn_id, seen === undefined ? line : { ...seen, amount: seen.amount + line.amount });
  }
  return [...byTxn.values()];
};

const seriesData = (scope: BlockScope, source: Source, top: number | undefined): BlockData & { type: "series" } => {
  if (source.kind === "snapshot") {
    return fromRows(source.rows);
  }
  if (source.kind === "sql") {
    const rows = scope.ctx.sqlRows.get(`${scope.frame}.${scope.block}`);
    if (rows === undefined) return { type: "series", data: [], x: [], series: [] };
    if (typeof rows === "string") throw new Error(rows);
    return fromRows(rows);
  }
  const groups = scope.spec.groups ?? {};
  const window = windowOrThrow(source.window, scope.ctx.today);
  const lines = filterLines(scope.ctx.lines, source, window, groups);
  const xDim = dimension(source.group_by ?? "month", groups, multiYearOf(window));
  const seriesDim = source.series_by === undefined ? null : dimension(source.series_by, groups, multiYearOf(window));
  if (xDim === null) throw new Error(`Unknown dimension ${source.group_by}`);
  const grouped = groupBy(lines, source.measure, window, xDim, seriesDim, top ?? source.top);
  const data: Datum[] = [];
  for (const x of grouped.x) {
    for (const series of grouped.series) {
      const cell = grouped.cells.get(cellKey(x.key, series.key)) ?? [];
      data.push({
        key: x.key,
        label: x.label,
        value: round(aggregate(source.measure, cell)),
        ...(seriesDim === null ? {} : { series: series.key }),
        drill: cell.length > 0,
      });
    }
  }
  return { type: "series", data, x: grouped.x, series: seriesDim === null ? [] : grouped.series };
};

const fromRows = (rows: ReadonlyArray<{ key: string; value: number; label?: string; series?: string }>): BlockData & { type: "series" } => {
  const x: Array<{ key: string; label: string }> = [];
  const seriesKeys: string[] = [];
  for (const row of rows) {
    if (!x.some((item) => item.key === row.key)) x.push({ key: row.key, label: row.label ?? row.key });
    if (row.series !== undefined && !seriesKeys.includes(row.series)) seriesKeys.push(row.series);
  }
  return {
    type: "series",
    data: rows.map((row) => ({ key: row.key, label: row.label ?? row.key, value: row.value, ...(row.series === undefined ? {} : { series: row.series }), drill: false })),
    x,
    series: seriesKeys.map((key) => ({ key, label: key })),
  };
};

const round = (value: number): number => Math.round(value * 100) / 100;

const metricValue = (scope: BlockScope, source: MetricSource, windowExpression: string): number => {
  const window = windowOrThrow(windowExpression, scope.ctx.today);
  const lines = filterLines(scope.ctx.lines, source, window, scope.spec.groups ?? {});
  const value = aggregate(source.measure, lines);
  const perMonth = source.per === "month" && source.measure !== "avg_ticket";
  return round(perMonth ? value / window.months.length : value);
};

const statData = (scope: BlockScope, block: Extract<Block, { type: "stat" }>): BlockData => {
  const source = block.source;
  if (source.kind !== "metric") {
    const series = seriesData(scope, source, undefined);
    return { type: "stat", value: series.data[0]?.value ?? 0, compare: series.data[1]?.value ?? null, sparkline: [] };
  }
  const value = metricValue(scope, source, source.window);
  const compare = source.compare === undefined ? null : metricValue(scope, source, source.compare);
  const sparkline =
    block.sparkline === "month" ? seriesData(scope, { ...source, group_by: "month", series_by: undefined }, undefined).data : [];
  return { type: "stat", value, compare, sparkline };
};

/**
 * A compare's two sides, cut into ONE set of rows: the top N is picked over both windows together, so a
 * merchant that is big on one side is never hidden inside Other on the other side (and shown there as $0).
 */
const compareSides = (
  block: Extract<Block, { type: "compare" }>,
  ctx: EngineContext,
  groups: Readonly<Record<string, StoryGroup>>,
) => {
  const side = (expression: string) => {
    const window = windowOrThrow(expression, ctx.today);
    return { window, lines: filterLines(ctx.lines, block.source, window, groups) };
  };
  const from = side(block.from);
  const to = side(block.to);
  const dim = dimension(block.source.group_by ?? ALL_DIMENSION, groups, multiYearOf(from.window) || multiYearOf(to.window));
  if (dim === null) throw new Error(`Unknown dimension ${block.source.group_by}`);
  const both = [...from.lines, ...to.lines];
  const x = [from, to].flatMap(({ window }) => groupBy(both, block.source.measure, window, dim, null, block.source.top).x);
  const labels = new Map(x.map((item) => [item.key, item.label]));
  const rowOf = (line: LineFact): string => {
    const key = dim.keyOf(line);
    return labels.has(key) ? key : OTHER;
  };
  return { from, to, labels, rowOf };
};

const compareData = (scope: BlockScope, block: Extract<Block, { type: "compare" }>): BlockData => {
  const { from, to, labels, rowOf } = compareSides(block, scope.ctx, scope.spec.groups ?? {});
  const perMonth = block.source.measure !== "avg_ticket" && block.source.measure !== "count";
  const valueOf = (side: typeof from, key: string): number =>
    round(aggregate(block.source.measure, side.lines.filter((line) => rowOf(line) === key)) / (perMonth ? side.window.months.length : 1));
  const rows = [...labels].map(([key, label]) => ({ key, label, from: valueOf(from, key), to: valueOf(to, key) }));
  // A row with nothing on either side says nothing.
  return { type: "compare", rows: block.source.group_by === undefined ? rows : rows.filter((row) => row.from !== 0 || row.to !== 0) };
};

const distributionData = (scope: BlockScope, block: Extract<Block, { type: "distribution" }>): BlockData => {
  const groups = scope.spec.groups ?? {};
  const window = windowOrThrow(block.source.window, scope.ctx.today);
  const lines = perTransaction(filterLines(scope.ctx.lines, block.source, window, groups));
  const group = block.group === undefined ? undefined : groups[block.group];
  const dots = lines
    .slice(0, 3000)
    .map((line) => toTxnRef(line, group === undefined ? undefined : bucketOf(group, line)));
  const summary =
    group === undefined
      ? []
      : [...group.buckets.map((bucket) => ({ key: bucket.key, label: bucket.label })), { key: OTHER, label: "Other" }]
          .map(({ key, label }) => {
            const inBucket = lines.filter((line) => bucketOf(group, line) === key);
            return { key, label, total: round(aggregate(block.source.measure, inBucket)), count: inBucket.length };
          })
          .filter((row) => row.key !== OTHER || row.count > 0);
  return { type: "dots", dots, groups: summary };
};

const calendarData = (scope: BlockScope, block: Extract<Block, { type: "calendar" }>): BlockData => {
  const window = windowOrThrow(block.source.window, scope.ctx.today);
  const lines = filterLines(scope.ctx.lines, block.source, window, scope.spec.groups ?? {});
  const byDay = new Map<string, LineFact[]>();
  for (const line of lines) byDay.set(line.date, [...(byDay.get(line.date) ?? []), line]);
  const cells: Array<{ date: string; value: number }> = [];
  const end = window.to < scope.ctx.today ? window.to : scope.ctx.today;
  for (let day = new Date(`${window.from}T00:00:00Z`); day.toISOString().slice(0, 10) <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    const dayLines = byDay.get(date) ?? [];
    cells.push({ date, value: block.cell === "count" ? aggregate("count", dayLines) : round(aggregate(block.source.measure, dayLines)) });
  }
  return { type: "calendar", cells };
};

const flowData = (scope: BlockScope, block: Extract<Block, { type: "flow" }>): BlockData => {
  const groups = scope.spec.groups ?? {};
  const window = windowOrThrow(block.source.window, scope.ctx.today);
  const lines = filterLines(scope.ctx.lines, block.source, window, groups);
  const dims = block.levels.map((level) => dimension(level, groups, multiYearOf(window)));
  const rootLabel = block.source.measure === "income" ? "Income" : "Spending";
  const nodes = new Map<string, { id: string; label: string; level: number; value: number }>();
  const links = new Map<string, { source: string; target: string; value: number }>();
  nodes.set("root", { id: "root", label: rootLabel, level: 0, value: round(aggregate(block.source.measure, lines)) });
  // Keep the 8 biggest nodes per level; the rest flow into Other so the widths still add up.
  const keptByLevel = dims.map((dim) => {
    if (dim === null) return new Set<string>();
    const totals = new Map<string, number>();
    for (const line of lines) totals.set(dim.keyOf(line), (totals.get(dim.keyOf(line)) ?? 0) + lineValue(block.source.measure, line));
    return new Set([...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([key]) => key));
  });
  for (const line of lines) {
    let parent = "root";
    dims.forEach((dim, index) => {
      if (dim === null) return;
      const rawKey = dim.keyOf(line);
      const key = keptByLevel[index].has(rawKey) ? rawKey : OTHER;
      const id = `${index + 1}:${parent === "root" ? "" : `${parent}/`}${key}`;
      const value = lineValue(block.source.measure, line);
      const node = nodes.get(id) ?? { id, label: key === OTHER ? "Other" : dim.labelOf(key, line), level: index + 1, value: 0 };
      nodes.set(id, { ...node, value: node.value + value });
      const linkKey = `${parent}->${id}`;
      const link = links.get(linkKey) ?? { source: parent, target: id, value: 0 };
      links.set(linkKey, { ...link, value: link.value + value });
      parent = id;
    });
  }
  return {
    type: "flow",
    nodes: [...nodes.values()].map((node) => ({ ...node, value: round(node.value) })).filter((node) => node.value > 0),
    links: [...links.values()].map((link) => ({ ...link, value: round(link.value) })).filter((link) => link.value > 0),
  };
};

const scenarioData = (scope: BlockScope, block: Extract<Block, { type: "scenario" }>): BlockData => {
  const window = windowOrThrow(block.source.window, scope.ctx.today);
  const lines = filterLines(scope.ctx.lines, block.source, window, scope.spec.groups ?? {});
  const months = window.months.length;
  const total = aggregate("spend", lines);
  const count = aggregate("count", lines);
  const usd = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;
  switch (block.formula) {
    case "cap": {
      const over = window.months.reduce((sum, month) => {
        const spent = aggregate("spend", lines.filter((line) => line.date.startsWith(month)));
        return sum + Math.max(0, spent - block.value);
      }, 0);
      return { type: "scenario", per_year: round((over / months) * 12), basis: `${months} months averaged ${usd(total / months)} a month against a ${usd(block.value)} cap` };
    }
    case "cut_pct":
      return { type: "scenario", per_year: round(((total / months) * 12 * block.value) / 100), basis: `${block.value}% of ${usd((total / months) * 12)} a year` };
    case "swap_cost": {
      const average = count === 0 ? 0 : total / count;
      const perYear = (count / months) * 12;
      return {
        type: "scenario",
        per_year: round(Math.max(0, perYear * (average - block.value))),
        basis: `${Math.round(perYear)} purchases a year at ${usd(average)} each, swapped for ${usd(block.value)}`,
      };
    }
  }
};

const evidenceData = (scope: BlockScope, block: Extract<Block, { type: "evidence" }>): BlockData => {
  const window = windowOrThrow(block.source.window, scope.ctx.today);
  const lines = perTransaction(filterLines(scope.ctx.lines, block.source, window, scope.spec.groups ?? {}));
  const sorted = [...lines].sort((a, b) => (block.sort === "date" ? b.date.localeCompare(a.date) : Math.abs(b.amount) - Math.abs(a.amount)));
  const limit = Math.max(1, Math.min(50, block.limit ?? 8));
  return { type: "rows", rows: sorted.slice(0, limit).map((line) => toTxnRef(line)), total_count: sorted.length };
};

const sourceNote = (block: Block): string | null => {
  if (!("source" in block)) return null;
  if (block.source.kind === "snapshot") return `From ${block.source.provenance}`;
  if (block.source.kind === "sql") return "Kumbara ledger (custom query)";
  return "Kumbara ledger";
};

const computeBlock = (scope: BlockScope, block: Block): BlockData => {
  switch (block.type) {
    case "text":
    case "callout":
      return { type: "none" };
    case "stat":
      return statData(scope, block);
    case "chart":
      return seriesData(scope, block.source, undefined);
    case "compare":
      return compareData(scope, block);
    case "breakdown":
      return seriesData(scope, block.source, block.source.kind === "metric" ? (block.source.top ?? 8) : undefined);
    case "ranking":
      return seriesData(scope, block.source, block.top ?? 8);
    case "distribution":
      return distributionData(scope, block);
    case "calendar":
      return calendarData(scope, block);
    case "flow":
      return flowData(scope, block);
    case "scenario":
      return scenarioData(scope, block);
    case "evidence":
      return evidenceData(scope, block);
  }
};

export const renderBlock = (spec: StorySpec, ctx: EngineContext, frame: number, block: number): RenderedBlock => {
  const target = spec.frames[frame].blocks[block];
  try {
    return { block: target, data: computeBlock({ spec, ctx, frame, block }, target), source_note: sourceNote(target), error: null };
  } catch (cause) {
    return { block: target, data: { type: "none" }, source_note: sourceNote(target), error: cause instanceof Error ? cause.message : String(cause) };
  }
};

export const renderStory = (spec: StorySpec, ctx: EngineContext): Array<{ headline: string; blocks: RenderedBlock[] }> =>
  spec.frames.map((frame, f) => ({ headline: frame.headline, blocks: frame.blocks.map((_, b) => renderBlock(spec, ctx, f, b)) }));

// ---------- drill-down: the rows behind one value ----------

/** The transactions behind one datum of a metric block, newest first. Empty for non-metric sources. */
export const drillRows = (
  spec: StorySpec,
  ctx: EngineContext,
  frame: number,
  block: number,
  key: string | null,
  series: string | null,
): TxnRef[] => {
  const target: Block | undefined = spec.frames[frame]?.blocks[block];
  if (target === undefined || !("source" in target) || target.source.kind !== "metric") return [];
  const source = target.source;
  const groups = spec.groups ?? {};
  const toRows = (found: ReadonlyArray<LineFact>): TxnRef[] =>
    perTransaction(found)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((line) => toTxnRef(line));
  // A compare's datum is (group key, which window): the window rides in `series` as "from" or "to".
  if (target.type === "compare") {
    const sides = compareSides(target, ctx, groups);
    const { lines } = series === "from" ? sides.from : sides.to;
    return toRows(key === null ? lines : lines.filter((line) => sides.rowOf(line) === key));
  }
  const window = resolveWindow(source.window, ctx.today);
  if (typeof window === "string") return [];
  let lines = filterLines(ctx.lines, source, window, groups);
  const groupName = target.type === "distribution" ? target.group : source.group_by;
  if (key !== null && target.type !== "stat" && groupName !== undefined) {
    const dim = dimension(groupName, groups, multiYearOf(window));
    if (dim !== null) {
      if (key === OTHER && target.type !== "distribution") {
        const top = target.type === "ranking" ? (target.top ?? 8) : source.top ?? (target.type === "breakdown" ? 8 : undefined);
        const grouped = groupBy(lines, source.measure, window, dim, null, top);
        const named = new Set(grouped.x.map((item) => item.key).filter((item) => item !== OTHER));
        lines = lines.filter((line) => !named.has(dim.keyOf(line)));
      } else {
        lines = lines.filter((line) => dim.keyOf(line) === key);
      }
    }
  }
  if (series !== null && source.series_by !== undefined) {
    const dim = dimension(source.series_by, groups, multiYearOf(window));
    if (dim !== null) lines = lines.filter((line) => dim.keyOf(line) === series);
  }
  return toRows(lines);
};

// ---------- lint: the storytelling rules as checks ----------

const MONEY = /\$(\d[\d,]*(?:\.\d+)?)\s*(k)?/gi;

const moneyMentions = (text: string): number[] =>
  [...text.matchAll(MONEY)].map((match) => Number(match[1].replaceAll(",", "")) * (match[2] === undefined ? 1 : 1000));

const frameNumbers = (blocks: ReadonlyArray<RenderedBlock>): number[] => {
  const values: number[] = [];
  for (const { block, data } of blocks) {
    if (data.type === "stat") values.push(data.value, ...(data.compare === null ? [] : [data.compare, data.value - data.compare]));
    if (data.type === "series") {
      values.push(...data.data.map((datum) => datum.value));
      values.push(data.data.reduce((sum, datum) => sum + datum.value, 0));
    }
    if (data.type === "compare") values.push(...data.rows.flatMap((row) => [row.from, row.to, row.to - row.from]));
    if (data.type === "dots") values.push(...data.groups.map((group) => group.total));
    if (data.type === "scenario") values.push(data.per_year, data.per_year / 12);
    if (data.type === "rows") values.push(...data.rows.map((row) => Math.abs(row.amount)));
    if (block.type === "chart") values.push(...(block.reference_lines ?? []).map((line) => line.value));
    if (block.type === "scenario") values.push(block.value);
  }
  return values.map((value) => Math.abs(value));
};

/** A mentioned amount agrees with the data when one value rounds to it the way a writer would round. */
const agrees = (mentioned: number, values: ReadonlyArray<number>): boolean =>
  values.some((value) => {
    if (value === 0) return mentioned === 0;
    const tolerance = mentioned >= 1000 && mentioned % 1000 === 0 ? 0.1 : mentioned % 100 === 0 ? 0.06 : 0.03;
    return Math.abs(value - mentioned) / value <= tolerance || Math.abs(value - mentioned) < 1;
  });

const LINK = /\]\((kumbara:\/\/[^)\s]+)\)/g;

const linkIssues = (markdown: string, ctx: EngineContext): string[] => {
  const problems: string[] = [];
  for (const match of markdown.matchAll(LINK)) problems.push(...checkLink(match[1], ctx));
  return problems;
};

const checkLink = (href: string, ctx: EngineContext): string[] => {
  if (!href.startsWith("kumbara://")) return [];
  const resolved = resolveStoryLink(href);
  if (resolved === null) return [`"${href}" is not a link Kumbara knows`];
  const id = decodeURIComponent(href.replace(/^kumbara:\/\/[a-z]+\/?/, "").split(/[?#]/)[0] ?? "");
  if (id === "") return [];
  if (href.startsWith("kumbara://category/") && !ctx.known.categoryIds.has(id)) return [`No category with id "${id}"`];
  if (href.startsWith("kumbara://merchant/") && !ctx.known.merchantKeys.has(id)) return [`No merchant "${id}"`];
  if (href.startsWith("kumbara://txn/") && !ctx.known.txnIds.has(id)) return [`No transaction "${id}"`];
  if (href.startsWith("kumbara://story/") && !ctx.known.storyIds.has(id)) return [`No story "${id}"`];
  return [];
};

const words = (text: string): number => text.split(/\s+/).filter((word) => word !== "").length;

export const lintStory = (
  spec: StorySpec,
  frames: ReadonlyArray<{ headline: string; blocks: ReadonlyArray<RenderedBlock> }>,
  ctx: EngineContext,
): LintIssue[] => {
  const issues: LintIssue[] = [];
  const add = (frame: number, block: number | null, rule: string, message: string) => issues.push({ frame, block, rule, message });
  frames.forEach((frame, f) => {
    if (frame.blocks.length > 3) add(f, null, "split-frame", `${frame.blocks.length} blocks: a frame makes one point; split it`);
    const prose = frame.blocks.reduce(
      (sum, { block }) => sum + (block.type === "text" || block.type === "callout" ? words(block.markdown) : 0),
      0,
    );
    if (prose > 60) add(f, null, "split-frame", `${prose} words of prose: keep a frame under about 60 so it fits one screen`);
    if (words(frame.headline) < 3) add(f, null, "say-the-point", `Headline "${frame.headline}" names a topic; say the point as a sentence`);

    const numbers = frameNumbers(frame.blocks);
    const texts: Array<[number | null, string]> = [[null, frame.headline]];
    frame.blocks.forEach(({ block, data, error }, b) => {
      if (error !== null) add(f, b, "block-error", error);
      if (block.type === "text" || block.type === "callout") texts.push([b, block.markdown]);
      if (block.type === "callout" && block.action !== undefined) {
        for (const problem of checkLink(block.action.href, ctx)) add(f, b, "broken-link", problem);
      }
      if (block.type === "text" || block.type === "callout") {
        for (const problem of linkIssues(block.markdown, ctx)) add(f, b, "broken-link", problem);
      }
      if ("takeaway" in block && words(block.takeaway) < 3) {
        add(f, b, "say-the-point", `Title "${block.takeaway}" names a topic; state the takeaway ("Groceries fell for 3 months")`);
      }
      if ("focus" in block && block.focus !== undefined) {
        if (block.focus.length > 1 && block.type !== "distribution") add(f, b, "one-accent", "More than one focus key: one accent per chart");
        const keys = data.type === "series" ? data.x.map((x) => x.key) : data.type === "compare" ? data.rows.map((row) => row.key) : data.type === "dots" ? data.groups.map((group) => group.key) : null;
        for (const key of block.focus) {
          if (keys !== null && !keys.includes(key)) add(f, b, "focus-missing", `Focus "${key}" is not in the data (${keys.slice(0, 8).join(", ")})`);
        }
      }
      if (block.type === "chart" && data.type === "series" && data.x.length <= 2 && data.series.length <= 1) {
        add(f, b, "use-a-stat", "One or two values read better as a stat than as a chart");
      }
      if (block.type === "chart" && block.mark === "line" && data.type === "series" && data.series.length > 8) {
        add(f, b, "too-many-lines", `${data.series.length} lines: use a heatmap past about 8 series`);
      }
      if (block.type === "breakdown" && block.mark === "pie" && data.type === "series" && data.x.length > 3) {
        add(f, b, "no-pie", `A pie with ${data.x.length} slices: use a sorted bar (readers compare lengths better than angles)`);
      }
      if (data.type === "dots" && data.groups.length > 0) {
        const total = data.groups.reduce((sum, group) => sum + group.count, 0);
        const other = data.groups.find((group) => group.key === OTHER)?.count ?? 0;
        if (total > 0 && other / total > 0.1) add(f, b, "group-other", `${Math.round((other / total) * 100)}% of rows match no bucket; add a catch-all or widen the rules`);
      }
    });
    for (const [b, text] of texts) {
      for (const mentioned of moneyMentions(text)) {
        if (numbers.length > 0 && !agrees(mentioned, numbers)) {
          add(f, b, "prose-vs-data", `The text says $${mentioned.toLocaleString("en-US")}, but no value in this frame is close to it`);
        }
      }
    }
  });
  return issues;
};

/** Every month a spec's windows touch, so the store fetches lines once. */
export const monthsNeeded = (spec: StorySpec, today: string): { from: string; to: string } | null => {
  const expressions: string[] = [];
  for (const frame of spec.frames) {
    for (const block of frame.blocks) {
      if ("source" in block && block.source.kind === "metric") {
        expressions.push(block.source.window);
        if (block.source.compare !== undefined) expressions.push(block.source.compare);
      }
      if (block.type === "compare") expressions.push(block.from, block.to);
    }
  }
  const windows = expressions.map((expression) => resolveWindow(expression, today)).filter((window): window is Window => typeof window !== "string");
  if (windows.length === 0) return null;
  return {
    from: windows.reduce((min, window) => (window.months[0] < min ? window.months[0] : min), windows[0].months[0]),
    to: windows.reduce((max, window) => {
      const last = window.months[window.months.length - 1];
      return last > max ? last : max;
    }, windows[0].months[windows[0].months.length - 1]),
  };
};
