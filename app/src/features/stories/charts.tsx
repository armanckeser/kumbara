// Story charts: plain SVG, drawn from the server's computed BlockData (R2: no math here beyond layout).
// One rule for every chart: everything is gray except the key the story points at, which takes the accent.
// The reader can tap any value that has rows behind it to see those transactions.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Annotation, Block, BlockData, Datum, ReferenceLine, TxnRef, ValueFormat } from "../../../domain/story";

export const ACCENT = "var(--primary)";
export const GRAY = "var(--color-text-muted)";
const INK = "var(--color-text-secondary)";
const GRID = "var(--color-border-subtle)";
const DANGER = "var(--color-danger)";

const OTHER = "__other__";

export type Drill = (key: string | null, series: string | null, label: string) => void;

const USD_FULL = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const USD_CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export const formatValue = (value: number, format: ValueFormat = "usd"): string => {
  if (format === "count") return Math.round(value).toLocaleString("en-US");
  if (format === "percent") return `${Math.round(value)}%`;
  return Math.abs(value) < 100 && value % 1 !== 0 ? USD_CENTS.format(value) : USD_FULL.format(value);
};

const formatAxis = (value: number, format: ValueFormat = "usd"): string => {
  if (format === "count") return String(Math.round(value));
  if (format === "percent") return `${Math.round(value)}%`;
  const size = Math.abs(value);
  if (size >= 1000) return `$${(value / 1000).toFixed(size >= 10000 ? 0 : 1)}k`;
  return `$${Math.round(value)}`;
};

/** Round an axis max up to a readable number, with 4 ticks. */
const niceMax = (value: number): number => {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= value / 4) ?? 10;
  return Math.ceil(value / (step * magnitude)) * step * magnitude;
};

const ticks = (max: number): number[] => [0, max / 4, max / 2, (3 * max) / 4, max];

const accentOf = (accent: ReadonlyArray<string>, key: string): boolean => accent.includes(key);

/** Charts draw at their real pixel width, so 12px text stays 12px on a phone instead of shrinking. */
const ChartWidth = createContext(600);

function Sized({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 600);
      if (next > 0) setWidth(Math.max(300, Math.min(720, next)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="w-full min-w-0">
      <ChartWidth.Provider value={width}>{children}</ChartWidth.Provider>
    </div>
  );
}

function Svg({ height, children, label }: { height: number; children: ReactNode; label: string }) {
  const W = useContext(ChartWidth);
  return (
  <svg viewBox={`0 0 ${W} ${height}`} className="block h-auto w-full max-w-full min-w-0" role="img" aria-label={label}>
    {children}
  </svg>
  );
}

const hit = (drill: Drill | null, datum: Datum) =>
  drill !== null && datum.drill
    ? {
        onClick: () => drill(datum.key, datum.series ?? null, datum.label),
        className: "cursor-pointer",
        role: "button",
        tabIndex: 0,
      }
    : {};

// ---------- horizontal ranking (bar_sorted, lollipop, dot) ----------

function Ranking({ data, accent, format, drill, mark }: { data: ReadonlyArray<Datum>; accent: ReadonlyArray<string>; format?: ValueFormat; drill: Drill | null; mark: "bar" | "lollipop" }) {
  const W = useContext(ChartWidth);
  const rowHeight = 30;
  const labelWidth = Math.min(170, Math.round(W * 0.34));
  const max = Math.max(...data.map((datum) => datum.value), 1);
  const span = W - labelWidth - 80;
  return (
    <Svg height={data.length * rowHeight + 4} label="Ranking">
      {data.map((datum, index) => {
        const y = index * rowHeight;
        const width = Math.max(1, (Math.max(0, datum.value) / max) * span);
        const on = accentOf(accent, datum.key);
        const color = on ? ACCENT : GRAY;
        return (
          <g key={`${datum.key}-${index}`} {...hit(drill, datum)}>
            <rect x={0} y={y} width={W} height={rowHeight} fill="transparent" />
            <text x={labelWidth - 10} y={y + rowHeight / 2 + 5} textAnchor="end" fontSize={14} fill={on ? "var(--color-text-primary)" : INK}>
              {truncate(datum.key === OTHER ? "Other" : datum.label, Math.floor(labelWidth / 8))}
            </text>
            {mark === "bar" ? (
              <rect x={labelWidth} y={y + 6} width={width} height={rowHeight - 12} rx={3} fill={color} />
            ) : (
              <>
                <line x1={labelWidth} x2={labelWidth + width} y1={y + rowHeight / 2} y2={y + rowHeight / 2} stroke={color} strokeWidth={2} />
                <circle cx={labelWidth + width} cy={y + rowHeight / 2} r={6} fill={color} />
              </>
            )}
            <text x={labelWidth + width + 8} y={y + rowHeight / 2 + 5} fontSize={13} className="font-mono" fill={on ? "var(--color-text-primary)" : INK}>
              {formatValue(datum.value, format)}
            </text>
          </g>
        );
      })}
    </Svg>
  );
}

const truncate = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

// ---------- time charts (bar, line, area, stacked, heatmap, slope) ----------

interface TimeProps {
  readonly data: Extract<BlockData, { type: "series" }>;
  readonly mark: string;
  readonly accent: ReadonlyArray<string>;
  readonly format?: ValueFormat;
  readonly annotations: ReadonlyArray<Annotation>;
  readonly references: ReadonlyArray<ReferenceLine>;
  readonly drill: Drill | null;
}

const PAD = { left: 52, right: 16, top: 28, bottom: 30 };

function TimeChart({ data, mark, accent, format, annotations, references, drill }: TimeProps) {
  const W = useContext(ChartWidth);
  const height = 260;
  const plotW = W - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const xs = data.x;
  const seriesKeys: Array<string | null> = data.series.length === 0 ? [null] : data.series.map((series) => series.key);
  const stacked = mark === "stacked_bar" || mark === "stacked_area";
  const valueAt = (x: string, series: string | null) =>
    data.data.find((datum) => datum.key === x && (series === null || datum.series === series));
  const totals = xs.map((x) => seriesKeys.reduce((sum, series) => sum + Math.max(0, valueAt(x.key, series)?.value ?? 0), 0));
  const peak = stacked ? Math.max(...totals, 0) : Math.max(...data.data.map((datum) => datum.value), 0);
  const max = niceMax(Math.max(peak, ...references.map((line) => line.value)));
  const band = plotW / Math.max(1, xs.length);
  const xAt = (index: number) => PAD.left + band * index + band / 2;
  const yAt = (value: number) => PAD.top + plotH - (Math.max(0, value) / max) * plotH;
  const index = new Map(xs.map((x, position) => [x.key, position]));
  const labelEvery = Math.ceil(xs.length / 12);
  // Series accent: a series key in focus is the story's point; with one series, an x key in focus is.
  const seriesOn = (series: string | null) => series !== null && accentOf(accent, series);
  const singleColor = (x: string, value: number, series: string | null) => {
    const broken = references.some((line) => (line.good === "below" && value > line.value) || (line.good === "above" && value < line.value));
    if (seriesKeys.length > 1) return seriesOn(series) ? ACCENT : GRAY;
    if (broken) return DANGER;
    return accent.length === 0 || accentOf(accent, x) ? (accent.length === 0 ? INK : ACCENT) : GRAY;
  };

  const grid = ticks(max).map((tick) => (
    <g key={tick}>
      <line x1={PAD.left} x2={W - PAD.right} y1={yAt(tick)} y2={yAt(tick)} stroke={GRID} />
      <text x={PAD.left - 8} y={yAt(tick) + 4} textAnchor="end" fontSize={11} fill={GRAY} className="font-mono">
        {formatAxis(tick, format)}
      </text>
    </g>
  ));
  const xLabels = xs.map((x, position) =>
    position % labelEvery === 0 || position === xs.length - 1 ? (
      <text key={x.key} x={xAt(position)} y={height - 10} textAnchor="middle" fontSize={11} fill={GRAY}>
        {x.label}
      </text>
    ) : null,
  );

  const marks: ReactNode[] = [];
  if (mark === "heatmap") {
    const rowH = Math.min(28, plotH / Math.max(1, seriesKeys.length));
    const heatMax = Math.max(...data.data.map((datum) => datum.value), 1);
    data.series.forEach((series, row) => {
      marks.push(
        <text key={`l${series.key}`} x={PAD.left - 6} y={PAD.top + row * rowH + rowH / 2 + 4} textAnchor="end" fontSize={11} fill={INK}>
          {truncate(series.label, 10)}
        </text>,
      );
      xs.forEach((x, column) => {
        const datum = valueAt(x.key, series.key);
        if (datum === undefined) return;
        marks.push(
          <rect
            key={`${series.key}-${x.key}`}
            x={PAD.left + band * column + 1}
            y={PAD.top + row * rowH + 1}
            width={band - 2}
            height={rowH - 2}
            rx={2}
            fill={seriesOn(series.key) ? ACCENT : INK}
            opacity={0.08 + 0.92 * (datum.value / heatMax)}
            {...hit(drill, datum)}
          >
            <title>{`${series.label}, ${x.label}: ${formatValue(datum.value, format)}`}</title>
          </rect>,
        );
      });
    });
    return (
      <Svg height={PAD.top + seriesKeys.length * rowH + PAD.bottom} label="Heatmap">
        {marks}
        {xs.map((x, position) =>
          position % labelEvery === 0 ? (
            <text key={x.key} x={xAt(position)} y={PAD.top + seriesKeys.length * rowH + 16} textAnchor="middle" fontSize={11} fill={GRAY}>
              {x.label}
            </text>
          ) : null,
        )}
      </Svg>
    );
  }

  if (mark === "bar" || mark === "stacked_bar") {
    const barW = Math.min(44, band * 0.7);
    xs.forEach((x, position) => {
      let base = 0;
      seriesKeys.forEach((series) => {
        const datum = valueAt(x.key, series);
        if (datum === undefined) return;
        const top = stacked ? base + Math.max(0, datum.value) : datum.value;
        const y = yAt(top);
        const barH = yAt(stacked ? base : 0) - y;
        marks.push(
          <rect
            key={`${x.key}-${series}`}
            x={xAt(position) - barW / 2}
            y={y}
            width={barW}
            height={Math.max(0, barH)}
            rx={stacked ? 0 : 3}
            fill={singleColor(x.key, datum.value, series)}
            opacity={stacked && !seriesOn(series) ? 0.35 + 0.5 * (seriesKeys.indexOf(series) % 2) : 1}
            {...hit(drill, datum)}
          >
            <title>{`${x.label}${series === null ? "" : `, ${data.series.find((s) => s.key === series)?.label ?? ""}`}: ${formatValue(datum.value, format)}`}</title>
          </rect>,
        );
        base = top;
      });
    });
  } else {
    // line, area, stacked_area, slope, dot
    const slope = mark === "slope";
    const positions = slope ? [0, xs.length - 1].filter((value, position, all) => all.indexOf(value) === position) : xs.map((_, position) => position);
    const slopeX = (position: number) => (slope ? (position === 0 ? PAD.left + 90 : W - PAD.right - 110) : xAt(position));
    const lower = new Map<number, number>();
    const ordered = [...seriesKeys].sort((a, b) => Number(seriesOn(a)) - Number(seriesOn(b)));
    ordered.forEach((series) => {
      const points = positions
        .map((position) => {
          const datum = valueAt(xs[position].key, series);
          if (datum === undefined) return null;
          const below = stacked ? (lower.get(position) ?? 0) : 0;
          const top = below + (stacked ? Math.max(0, datum.value) : datum.value);
          if (stacked) lower.set(position, top);
          return { position, datum, x: slopeX(position), y: yAt(top), y0: yAt(below) };
        })
        .filter((point) => point !== null);
      if (points.length === 0) return;
      const on = seriesKeys.length === 1 ? accent.length === 0 || points.some((point) => accentOf(accent, point.datum.key)) : seriesOn(series);
      const color = on ? ACCENT : GRAY;
      const path = points.map((point, step) => `${step === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
      if (mark === "area" || mark === "stacked_area") {
        const floor = points.map((point) => `L${point.x},${point.y0}`).reverse().join(" ");
        marks.push(<path key={`a${series}`} d={`${path} ${floor} Z`} fill={color} opacity={on ? 0.35 : 0.18} />);
      }
      if (mark !== "dot") {
        marks.push(<path key={`l${series}`} d={path} fill="none" stroke={color} strokeWidth={on ? 2.5 : 1.5} />);
      }
      for (const point of points) {
        const pointOn = seriesKeys.length === 1 ? accentOf(accent, point.datum.key) || mark === "dot" || slope : on;
        if (pointOn || slope || mark === "dot") {
          marks.push(
            <circle key={`p${series}-${point.position}`} cx={point.x} cy={point.y} r={pointOn ? 5 : 3.5} fill={pointOn ? color : GRAY} {...hit(drill, point.datum)}>
              <title>{`${point.datum.label}: ${formatValue(point.datum.value, format)}`}</title>
            </circle>,
          );
        } else if (point.datum.drill && drill !== null) {
          marks.push(
            <circle key={`h${series}-${point.position}`} cx={point.x} cy={point.y} r={12} fill="transparent" {...hit(drill, point.datum)}>
              <title>{`${point.datum.label}: ${formatValue(point.datum.value, format)}`}</title>
            </circle>,
          );
        }
      }
      // Direct labels at the line's end, not a legend (one fewer lookup for the eye).
      const last = points[points.length - 1];
      if (seriesKeys.length > 1 || slope) {
        const name = data.series.find((item) => item.key === series)?.label ?? "";
        marks.push(
          <text key={`n${series}`} x={last.x + 8} y={last.y + 4} fontSize={12} fill={on ? "var(--color-text-primary)" : INK}>
            {slope ? `${formatAxis(last.datum.value, format)} ${truncate(name, 14)}` : truncate(name, 14)}
          </text>,
        );
        if (slope && points.length > 1) {
          marks.push(
            <text key={`s${series}`} x={points[0].x - 8} y={points[0].y + 4} fontSize={12} textAnchor="end" fill={on ? "var(--color-text-primary)" : INK}>
              {formatAxis(points[0].datum.value, format)}
            </text>,
          );
        }
      }
    });
    if (slope) {
      return (
        <Svg height={height} label="Slope chart">
          {marks}
          {positions.map((position) => (
            <text key={position} x={slopeX(position)} y={height - 10} textAnchor="middle" fontSize={12} fill={GRAY}>
              {xs[position].label}
            </text>
          ))}
        </Svg>
      );
    }
  }

  const notes = annotations.map((note, position) => {
    const [fromKey, toKey] = note.at.split("..");
    const from = index.get(fromKey);
    if (from === undefined) return null;
    const to = toKey === undefined ? from : (index.get(toKey) ?? from);
    const x1 = xAt(from) - (toKey === undefined ? 0 : band / 2);
    const x2 = xAt(to) + (toKey === undefined ? 0 : band / 2);
    const labelY = PAD.top - 10;
    return (
      <g key={`note${position}`}>
        {toKey === undefined ? (
          <line x1={x1} x2={x1} y1={PAD.top - 4} y2={PAD.top + plotH} stroke={INK} strokeDasharray="2 3" />
        ) : (
          <rect x={x1} y={PAD.top - 4} width={x2 - x1} height={plotH + 4} fill={INK} opacity={0.08} />
        )}
        <text x={Math.min(Math.max(x1, PAD.left), W - 160)} y={labelY} fontSize={12} fill="var(--color-text-primary)">
          {truncate(note.text, 32)}
        </text>
      </g>
    );
  });

  const refs = references.map((line) => (
    <g key={`ref${line.label}`}>
      <line x1={PAD.left} x2={W - PAD.right} y1={yAt(line.value)} y2={yAt(line.value)} stroke="var(--color-text-primary)" strokeDasharray="5 4" opacity={0.7} />
      <text x={W - PAD.right} y={yAt(line.value) - 6} textAnchor="end" fontSize={12} fill="var(--color-text-primary)">
        {line.label} {formatAxis(line.value, format)}
      </text>
    </g>
  ));

  return (
    <Svg height={height} label="Chart">
      {grid}
      {notes}
      {marks}
      {refs}
      {xLabels}
    </Svg>
  );
}

// ---------- part-to-whole ----------

function Breakdown({ data, mark, accent, drill }: { data: ReadonlyArray<Datum>; mark: string; accent: ReadonlyArray<string>; drill: Drill | null }) {
  const W = useContext(ChartWidth);
  const positive = data.filter((datum) => datum.value > 0);
  const total = positive.reduce((sum, datum) => sum + datum.value, 0);
  if (total === 0) return <Empty />;
  const shade = (datum: Datum) => (accentOf(accent, datum.key) ? ACCENT : GRAY);
  const opacity = (datum: Datum, position: number) => (accentOf(accent, datum.key) ? 1 : 0.9 - (position % 4) * 0.18);
  const legend = (
    <ul className="mt-3 flex max-w-sm flex-col gap-1 text-sm">
      {positive.map((datum, position) => (
        <li key={datum.key}>
          <button
            type="button"
            disabled={drill === null || !datum.drill}
            onClick={() => drill?.(datum.key, null, datum.label)}
            className="flex w-full items-center gap-2 text-left disabled:cursor-default"
          >
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: shade(datum), opacity: opacity(datum, position) }} />
            <span className={accentOf(accent, datum.key) ? "text-text-primary" : "text-text-secondary"}>{datum.key === OTHER ? "Other" : datum.label}</span>
            <span className="ml-auto font-mono text-text-secondary">{Math.round((datum.value / total) * 100)}%</span>
          </button>
        </li>
      ))}
    </ul>
  );

  if (mark === "waffle") {
    // 100 squares; each part gets its rounded share, largest remainders first so the grid stays at 100.
    const raw = positive.map((datum) => (datum.value / total) * 100);
    const cells = raw.map(Math.floor);
    const order: Array<[number, number]> = raw.map((value, position): [number, number] => [value - Math.floor(value), position]).sort((a, b) => b[0] - a[0]);
    const missing = 100 - cells.reduce((sum, value) => sum + value, 0);
    for (let i = 0; i < missing; i += 1) cells[order[i % order.length][1]] += 1;
    const cellSize = W / 20;
    const squares: ReactNode[] = [];
    let count = 0;
    cells.forEach((size, part) => {
      for (let i = 0; i < size; i += 1, count += 1) {
        const column = count % 20;
        const row = Math.floor(count / 20);
        squares.push(<rect key={count} x={column * cellSize} y={row * cellSize} width={cellSize - 3} height={cellSize - 3} rx={2} fill={shade(positive[part])} opacity={opacity(positive[part], part)} />);
      }
    });
    return (
      <div>
        <Svg height={cellSize * 5} label="Waffle chart">{squares}</Svg>
        {legend}
      </div>
    );
  }

  if (mark === "pie") {
    let angle = -Math.PI / 2;
    const arcs = positive.map((datum, position) => {
      const sweep = (datum.value / total) * Math.PI * 2;
      const start = angle;
      angle += sweep;
      const r = 90;
      const inner = 54;
      const [cx, cy] = [W / 2, 100];
      const point = (radius: number, at: number) => `${cx + radius * Math.cos(at)},${cy + radius * Math.sin(at)}`;
      const large = sweep > Math.PI ? 1 : 0;
      const d = `M${point(r, start)} A${r},${r} 0 ${large} 1 ${point(r, angle)} L${point(inner, angle)} A${inner},${inner} 0 ${large} 0 ${point(inner, start)} Z`;
      return <path key={datum.key} d={d} fill={shade(datum)} opacity={opacity(datum, position)} stroke="var(--color-surface)" strokeWidth={2} {...hit(drill, datum)} />;
    });
    return (
      <div>
        <Svg height={200} label="Donut chart">{arcs}</Svg>
        {legend}
      </div>
    );
  }

  // stacked_bar (one 100% bar) and treemap (rows of rectangles, biggest first)
  if (mark === "treemap") {
    const height = 220;
    const rects: ReactNode[] = [];
    let y = 0;
    let remaining = total;
    let rest = [...positive];
    while (rest.length > 0) {
      // Fill a row with items until it holds at least a third of what's left, then move down.
      const row: Datum[] = [];
      let rowSum = 0;
      while (rest.length > 0 && (rowSum < remaining / 3 || row.length === 0)) {
        row.push(rest[0]);
        rowSum += rest[0].value;
        rest = rest.slice(1);
      }
      const rowH = rest.length === 0 ? height - y : (rowSum / remaining) * (height - y);
      let x = 0;
      for (const datum of row) {
        const width = (datum.value / rowSum) * W;
        const position = positive.indexOf(datum);
        rects.push(
          <g key={datum.key} {...hit(drill, datum)}>
            <rect x={x + 1} y={y + 1} width={Math.max(0, width - 2)} height={Math.max(0, rowH - 2)} rx={3} fill={shade(datum)} opacity={opacity(datum, position)} />
            {width > 70 && rowH > 30 ? (
              <text x={x + 8} y={y + 20} fontSize={13} fill="var(--color-surface)">
                {truncate(datum.key === OTHER ? "Other" : datum.label, Math.floor(width / 8))}
              </text>
            ) : null}
          </g>,
        );
        x += width;
      }
      y += rowH;
      remaining -= rowSum;
    }
    return (
      <div>
        <Svg height={height} label="Treemap">{rects}</Svg>
        {legend}
      </div>
    );
  }

  let x = 0;
  return (
    <div>
      <Svg height={40} label="Share bar">
        {positive.map((datum, position) => {
          const width = (datum.value / total) * W;
          const node = <rect key={datum.key} x={x} y={0} width={Math.max(0, width - 2)} height={40} rx={3} fill={shade(datum)} opacity={opacity(datum, position)} {...hit(drill, datum)} />;
          x += width;
          return node;
        })}
      </Svg>
      {legend}
    </div>
  );
}

// ---------- compare: dumbbells, before (ring) to after (filled green) ----------

interface DumbbellProps {
  readonly rows: Extract<BlockData, { type: "compare" }>["rows"];
  readonly accent: ReadonlyArray<string>;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly format: ValueFormat;
  /** The values are averages over several months. */
  readonly monthly: boolean;
  readonly drill: Drill | null;
}

function Dumbbells({ rows, accent, fromLabel, toLabel, format, monthly, drill }: DumbbellProps) {
  const W = useContext(ChartWidth);
  if (rows.length === 0) return <Empty />;
  const single = rows.length === 1 && rows[0].key === "all";
  if (single) {
    const row = rows[0];
    const change = row.to - row.from;
    return (
      <div className="grid grid-cols-2 gap-4">
        {[
          { label: fromLabel, value: row.from, series: "from" },
          { label: toLabel, value: row.to, series: "to" },
        ].map((side) => (
          <button key={side.series} type="button" disabled={drill === null} onClick={() => drill?.(row.key, side.series, side.label)} className="text-left disabled:cursor-default">
            <div className="text-xs text-text-muted">{side.label}</div>
            <div className={`font-mono text-2xl ${side.series === "to" ? "text-primary" : "text-text-secondary"}`}>{formatValue(side.value, format)}</div>
          </button>
        ))}
        <div className="col-span-2 text-sm text-text-secondary">
          {change === 0 ? "No change" : `${change > 0 ? "Up" : "Down"} ${formatValue(Math.abs(change), format)}${format === "usd" ? " a month" : ""}${row.from > 0 ? ` (${Math.round((Math.abs(change) / row.from) * 100)}%)` : ""}`}
        </div>
      </div>
    );
  }
  // Both values sit in two columns on the right, earlier then later, so the dots never have to be read alone.
  const rowHeight = 36;
  const labelWidth = Math.min(170, Math.round(W * 0.32));
  const column = 58;
  const plotEnd = W - column * 2 - 14;
  const max = Math.max(...rows.flatMap((row) => [row.from, row.to]), 1);
  const xOf = (value: number) => labelWidth + (Math.max(0, value) / max) * (plotEnd - labelWidth);
  const whole = (value: number) => formatValue(Math.round(value), format);
  const tap = (row: DumbbellProps["rows"][number], series: "from" | "to") =>
    drill === null ? {} : { onClick: () => drill(row.key, series, `${row.label}, ${series === "from" ? fromLabel : toLabel}`), className: "cursor-pointer" };
  return (
    <div>
      <div className="mb-1 flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs">
        {monthly ? <span className="mr-auto text-text-muted">Average a month</span> : null}
        <span className="flex items-center gap-1.5 text-text-secondary"><span className="size-2.5 rounded-full border-2" style={{ borderColor: INK }} />{fromLabel}</span>
        <span className="flex items-center gap-1.5 text-primary"><span className="size-2.5 rounded-full" style={{ background: ACCENT }} />{toLabel}</span>
      </div>
      <Svg height={rows.length * rowHeight} label={`${fromLabel} compared with ${toLabel}`}>
        {rows.map((row, position) => {
          const y = position * rowHeight + rowHeight / 2;
          const on = accent.length === 0 || accentOf(accent, row.key);
          const start = xOf(row.from);
          const end = xOf(row.to);
          // The line stops at the ring's edge, so the ring stays hollow.
          const edge = Math.abs(end - start) <= 6 ? start : start + Math.sign(end - start) * 6;
          return (
            <g key={row.key}>
              <text x={labelWidth - 12} y={y + 5} textAnchor="end" fontSize={14} fontWeight={on ? 600 : 400} fill={on ? "var(--color-text-primary)" : INK}>{truncate(row.label, Math.floor((labelWidth - 12) / 8.4))}</text>
              <line x1={edge} x2={end} y1={y} y2={y} stroke={on ? INK : GRAY} strokeWidth={on ? 3 : 2} />
              <circle cx={end} cy={y} r={6} fill={ACCENT} />
              <circle cx={start} cy={y} r={5} fill="none" stroke={INK} strokeWidth={2} />
              <circle cx={start} cy={y} r={14} fill="transparent" {...tap(row, "from")} />
              <circle cx={end} cy={y} r={14} fill="transparent" {...tap(row, "to")} />
              <g {...tap(row, "from")}>
                <rect x={W - column * 2} y={y - rowHeight / 2} width={column} height={rowHeight} fill="transparent" />
                <text x={W - column - 6} y={y + 5} textAnchor="end" fontSize={13} className="font-mono" fill={INK}>{whole(row.from)}</text>
              </g>
              <g {...tap(row, "to")}>
                <rect x={W - column} y={y - rowHeight / 2} width={column} height={rowHeight} fill="transparent" />
                <text x={W} y={y + 5} textAnchor="end" fontSize={13} fontWeight={600} className="font-mono" fill={ACCENT}>{whole(row.to)}</text>
              </g>
            </g>
          );
        })}
      </Svg>
    </div>
  );
}

// ---------- distribution: every purchase as a dot ----------

function DotStrip({ data, accent, drill, onTxn }: { data: Extract<BlockData, { type: "dots" }>; accent: ReadonlyArray<string>; drill: Drill | null; onTxn: (txn: TxnRef) => void }) {
  const W = useContext(ChartWidth);
  const groups = data.groups.length > 0 ? data.groups : [{ key: "", label: "", total: 0, count: data.dots.length }];
  const amounts = data.dots.map((dot) => Math.abs(dot.amount));
  const max = Math.max(...amounts, 1);
  const min = Math.max(1, Math.min(...amounts, max));
  // Log scale: a $6 coffee and a $300 dinner both need room.
  const logMin = Math.log10(min);
  const logSpan = Math.max(0.5, Math.log10(max) - logMin);
  const labelWidth = groups.length > 1 ? 120 : 10;
  const plotW = W - labelWidth - 20;
  const xOf = (amount: number) => labelWidth + ((Math.log10(Math.max(1, amount)) - logMin) / logSpan) * plotW;
  const rowH = 46;
  const axis = [1, 3, 10, 30, 100, 300, 1000, 3000, 10000].filter((value) => value >= min * 0.9 && value <= max * 1.1);
  return (
    <Svg height={groups.length * rowH + 22} label="Every purchase">
      {groups.map((group, row) => {
        const on = accent.length === 0 || accentOf(accent, group.key);
        const dots = data.dots.filter((dot) => groups.length === 1 || dot.group === group.key);
        return (
          <g key={group.key}>
            {groups.length > 1 ? (
              <g {...(drill === null ? {} : { onClick: () => drill(group.key, null, group.label), className: "cursor-pointer" })}>
                <text x={labelWidth - 10} y={row * rowH + rowH / 2} textAnchor="end" fontSize={13} fill={on ? "var(--color-text-primary)" : INK}>{truncate(group.label, 14)}</text>
                <text x={labelWidth - 10} y={row * rowH + rowH / 2 + 15} textAnchor="end" fontSize={11} fill={GRAY} className="font-mono">{group.count} · {formatAxis(group.total)}</text>
              </g>
            ) : null}
            {dots.map((dot, position) => (
              <circle
                key={dot.txn_id}
                cx={xOf(Math.abs(dot.amount))}
                cy={row * rowH + rowH / 2 + (((position * 7919) % 17) - 8)}
                r={4}
                fill={on ? ACCENT : GRAY}
                opacity={0.55}
                className="cursor-pointer"
                onClick={() => onTxn(dot)}
              >
                <title>{`${dot.payee}, ${dot.date}: ${formatValue(Math.abs(dot.amount))}`}</title>
              </circle>
            ))}
          </g>
        );
      })}
      {axis.map((value) => (
        <text key={value} x={xOf(value)} y={groups.length * rowH + 16} textAnchor="middle" fontSize={11} fill={GRAY}>{formatAxis(value)}</text>
      ))}
    </Svg>
  );
}

// ---------- calendar ----------

function Calendar({ cells, cell }: { cells: Extract<BlockData, { type: "calendar" }>["cells"]; cell?: "amount" | "count" }) {
  const W = useContext(ChartWidth);
  if (cells.length === 0) return <Empty />;
  const max = Math.max(...cells.map((entry) => entry.value), 1);
  const first = new Date(`${cells[0].date}T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const size = Math.min(22, (W - 40) / Math.ceil((cells.length + lead) / 7) - 3);
  const days = ["M", "", "W", "", "F", "", ""];
  return (
    <Svg height={7 * (size + 3) + 6} label="Calendar">
      {days.map((day, row) => (
        <text key={row} x={0} y={row * (size + 3) + size - 4} fontSize={11} fill={GRAY}>{day}</text>
      ))}
      {cells.map((entry, position) => {
        const slot = position + lead;
        const column = Math.floor(slot / 7);
        const row = slot % 7;
        return (
          <rect key={entry.date} x={20 + column * (size + 3)} y={row * (size + 3)} width={size} height={size} rx={3} fill={entry.value > 0 ? ACCENT : "var(--color-surface-overlay)"} opacity={entry.value > 0 ? 0.25 + 0.75 * (entry.value / max) : 1}>
            <title>{`${entry.date}: ${cell === "count" ? entry.value : formatValue(entry.value)}`}</title>
          </rect>
        );
      })}
    </Svg>
  );
}

// ---------- flow (sankey) ----------

function Flow({ data, accent }: { data: Extract<BlockData, { type: "flow" }>; accent: ReadonlyArray<string> }) {
  const W = useContext(ChartWidth);
  const levels = Math.max(...data.nodes.map((node) => node.level), 0) + 1;
  const height = 300;
  const nodeW = 12;
  const gap = 6;
  const columnX = (level: number) => (levels === 1 ? 0 : (level / (levels - 1)) * (W - Math.min(150, W * 0.3) - nodeW));
  const rootValue = data.nodes.find((node) => node.level === 0)?.value ?? 1;
  const layout = new Map<string, { x: number; y: number; h: number; out: number; in: number }>();
  for (let level = 0; level < levels; level += 1) {
    const column = data.nodes.filter((node) => node.level === level).sort((a, b) => b.value - a.value);
    const free = height - gap * Math.max(0, column.length - 1);
    let y = 0;
    for (const node of column) {
      const h = Math.max(2, (node.value / rootValue) * free);
      layout.set(node.id, { x: columnX(level), y, h, out: 0, in: 0 });
      y += h + gap;
    }
  }
  const keyOf = (id: string) => id.split("/").pop()?.replace(/^\d+:/, "") ?? id;
  return (
    <Svg height={height} label="Flow">
      {[...data.links].sort((a, b) => (layout.get(a.target)?.y ?? 0) - (layout.get(b.target)?.y ?? 0)).map((link) => {
        const source = layout.get(link.source);
        const target = layout.get(link.target);
        if (source === undefined || target === undefined) return null;
        const sourceValue = data.nodes.find((node) => node.id === link.source)?.value ?? rootValue;
        const targetValue = data.nodes.find((node) => node.id === link.target)?.value ?? rootValue;
        // A band, not a stroke: each end is as tall as the link's share of that node.
        const fromH = (link.value / Math.max(1, sourceValue)) * source.h;
        const toH = (link.value / Math.max(1, targetValue)) * target.h;
        const a = source.y + source.out;
        const b = target.y + target.in;
        source.out += fromH;
        target.in += toH;
        const x0 = source.x + nodeW;
        const x1 = target.x;
        const mid = (x0 + x1) / 2;
        const on = accentOf(accent, keyOf(link.target));
        const d = `M${x0},${a} C${mid},${a} ${mid},${b} ${x1},${b} L${x1},${b + toH} C${mid},${b + toH} ${mid},${a + fromH} ${x0},${a + fromH} Z`;
        return <path key={`${link.source}-${link.target}`} d={d} fill={on ? ACCENT : GRAY} fillOpacity={on ? 0.6 : 0.25} />;
      })}
      {data.nodes.map((node) => {
        const box = layout.get(node.id);
        if (box === undefined) return null;
        const on = accentOf(accent, keyOf(node.id));
        return (
          <g key={node.id}>
            <rect x={box.x} y={box.y} width={nodeW} height={box.h} fill={on ? ACCENT : INK} />
            {box.h > 12 || node.level === levels - 1 ? (
              <text x={box.x + nodeW + 6} y={box.y + box.h / 2 + 4} fontSize={12} fill={on ? "var(--color-text-primary)" : INK}>
                {truncate(node.label, 16)} {formatAxis(node.value)}
              </text>
            ) : null}
          </g>
        );
      })}
    </Svg>
  );
}

const Empty = () => <p className="text-sm text-text-muted">No transactions in this window.</p>;

// ---------- stat ----------

function Stat({ block, data }: { block: Extract<Block, { type: "stat" }>; data: Extract<BlockData, { type: "stat" }> }) {
  const change = data.compare === null ? null : data.value - data.compare;
  const good = change === null || block.delta_good === undefined ? null : (change < 0) === (block.delta_good === "down");
  const spark = data.sparkline;
  const sparkMax = Math.max(...spark.map((datum) => datum.value), 1);
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <div className="text-sm text-text-secondary">{block.label}</div>
        <div className="font-mono text-4xl tracking-tight text-text-primary">{formatValue(data.value, block.format)}</div>
        {change !== null && data.compare !== null ? (
          <div className={`text-sm ${good === null ? "text-text-secondary" : good ? "text-primary" : "text-danger"}`}>
            {change === 0 ? "Same as before" : `${change > 0 ? "▲" : "▼"} ${formatValue(Math.abs(change), block.format)} vs ${formatValue(data.compare, block.format)}`}
          </div>
        ) : null}
      </div>
      {spark.length > 1 ? (
        <svg viewBox="0 0 120 36" className="h-9 w-28" aria-hidden="true">
          <path
            d={spark.map((datum, position) => `${position === 0 ? "M" : "L"}${(position / (spark.length - 1)) * 116 + 2},${34 - (datum.value / sparkMax) * 30}`).join(" ")}
            fill="none"
            stroke={ACCENT}
            strokeWidth={2}
          />
        </svg>
      ) : null}
    </div>
  );
}

// ---------- the switchboard ----------

export function BlockChart(props: {
  block: Block;
  data: BlockData;
  accent: ReadonlyArray<string>;
  drill: Drill | null;
  onTxn: (txn: TxnRef) => void;
}) {
  return (
    <Sized>
      <BlockChartAt {...props} />
    </Sized>
  );
}

function BlockChartAt({
  block,
  data,
  accent,
  drill,
  onTxn,
}: {
  block: Block;
  data: BlockData;
  accent: ReadonlyArray<string>;
  drill: Drill | null;
  onTxn: (txn: TxnRef) => void;
}) {
  if (block.type === "stat" && data.type === "stat") return <Stat block={block} data={data} />;
  if (block.type === "scenario" && data.type === "scenario") {
    return (
      <div>
        <div className="text-sm text-text-secondary">{block.label}</div>
        <div className="font-mono text-4xl tracking-tight text-primary">{formatValue(data.per_year)}<span className="text-lg text-text-secondary"> a year</span></div>
        <div className="text-sm text-text-muted">{data.basis}</div>
      </div>
    );
  }
  if (data.type === "series") {
    if (data.data.length === 0) return <Empty />;
    const format = "format" in block ? block.format : undefined;
    if (block.type === "breakdown") return <Breakdown data={data.data} mark={block.mark} accent={accent} drill={drill} />;
    const ranking = block.type === "ranking" || (block.type === "chart" && (block.mark === "bar_sorted" || block.mark === "lollipop" || block.mark === "dot") && data.series.length === 0 && !isTime(data));
    if (ranking) {
      const mark = block.type === "ranking" ? (block.mark === "lollipop" ? "lollipop" : "bar") : block.type === "chart" && block.mark !== "bar_sorted" ? "lollipop" : "bar";
      const sorted = [...data.data].sort((a, b) => (a.key === OTHER ? 1 : b.key === OTHER ? -1 : b.value - a.value));
      return <Ranking data={sorted} accent={accent} format={format} drill={drill} mark={mark} />;
    }
    if (block.type === "chart") {
      return (
        <TimeChart
          data={data}
          mark={block.mark}
          accent={accent}
          format={format}
          annotations={block.annotations ?? []}
          references={block.reference_lines ?? []}
          drill={drill}
        />
      );
    }
  }
  if (block.type === "compare" && data.type === "compare") {
    return <Dumbbells rows={data.rows} accent={accent} fromLabel={block.from_label ?? block.from} toLabel={block.to_label ?? block.to} format={block.source.measure === "count" ? "count" : "usd"} monthly={block.source.measure !== "count" && block.source.measure !== "avg_ticket" && /\.\.|^last_\d|ytd/.test(`${block.from} ${block.to}`)} drill={drill} />;
  }
  if (data.type === "dots") return <DotStrip data={data} accent={accent} drill={drill} onTxn={onTxn} />;
  if (block.type === "calendar" && data.type === "calendar") return <Calendar cells={data.cells} cell={block.cell} />;
  if (data.type === "flow") return data.nodes.length === 0 ? <Empty /> : <Flow data={data} accent={accent} />;
  if (data.type === "rows") return <TxnList rows={data.rows} total={data.total_count} onTxn={onTxn} />;
  return null;
}

const isTime = (data: Extract<BlockData, { type: "series" }>): boolean => data.x.length > 0 && /^\d{4}-\d{2}/.test(data.x[0].key);

export function TxnList({ rows, total, onTxn }: { rows: ReadonlyArray<TxnRef>; total?: number; onTxn: (txn: TxnRef) => void }) {
  const shown = rows;
  if (shown.length === 0) return <Empty />;
  return (
    <div>
      <ul className="divide-y divide-border-subtle">
        {shown.map((row) => (
          <li key={row.txn_id}>
            <button type="button" onClick={() => onTxn(row)} className="flex w-full items-center gap-3 py-2 text-left hover:bg-surface-overlay/50">
              <span className="w-14 shrink-0 font-mono text-xs text-text-muted">{row.date.slice(5)}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{row.payee}</span>
              <span className="font-mono text-sm text-text-secondary">{formatValue(Math.abs(row.amount))}</span>
            </button>
          </li>
        ))}
      </ul>
      {total !== undefined && total > shown.length ? <p className="mt-1 text-xs text-text-muted">{shown.length} of {total}</p> : null}
    </div>
  );
}
