import { useMemo, useState } from "react";
import { LineChart, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import type { ResolvedGame } from "../lib/types";
import { rollingExecutionSeries, ROLLING_WINDOW, MAX_SERIES_POINTS, actionAverages, perGameSeries, type ExecMetricKey } from "../lib/stats";
import { num } from "../lib/format";
import { axisStyle, tooltipStyle, gridStyle, dayTick, OPP_SERIES_COLOR } from "./chartStyle";
import { EXECUTION_BENCHMARK_STYLES, executionBenchmarkValue, type BenchmarkKind, type ExecutionBenchmarks } from "./executionBenchmarks";
import { BenchmarkAvailability } from "./ExecutionReferenceNotes";
import { renderChartLines, useChartEmphasis, type ExecutionChartLine } from "./executionChartLines";
import { actionBenchmarkValue, type SeriesDef } from "./executionMetrics";

export function ExecutionChartLegend({ lines, emphasis }: {
  lines: ExecutionChartLine[];
  emphasis: ReturnType<typeof useChartEmphasis>;
}) {
  return <ul className="execution-chart-legend" aria-label="Chart legend">
    {lines.map(line => <li key={line.key}>
      <button type="button" className={emphasis.active === line.key ? "emphasized" : undefined}
        aria-label={`Emphasize ${line.label}`}
        onPointerEnter={() => emphasis.setHovered(line.key)} onPointerLeave={() => emphasis.setHovered(null)}
        onFocus={() => { emphasis.setHovered(null); emphasis.setFocused(line.key); }} onBlur={() => emphasis.setFocused(null)}>
        <svg width="26" height="12" viewBox="0 0 26 12" aria-hidden="true">
          <line x1="1" x2="25" y1="6" y2="6" stroke={line.color} strokeWidth={line.kind === "mine" ? 3 : 1.5} strokeDasharray={line.dash} />
        </svg>
        <span>{line.label}</span>
      </button>
    </li>)}
  </ul>;
}

const ROLLING_METRICS: { key: ExecMetricKey; label: string; unit: string; color: string }[] = [
  { key: "lCancel", label: "L-cancel success", unit: "%", color: "var(--accent)" },
  { key: "groundTechSuccess", label: "Ground Tech Success", unit: "%", color: "#9adb4f" },
  { key: "wallTechSuccess", label: "Wall Tech Success", unit: "%", color: "#72d6a4" },
  { key: "opk", label: "Openings per kill", unit: "", color: "#e8b54d" },
  { key: "dpo", label: "Damage per opening", unit: "", color: "#3fcf8e" },
  { key: "ipm", label: "Inputs per minute", unit: "", color: "#6db3f2" },
];

/** Rolling ROLLING_WINDOW-game average of a single execution metric, chosen via chips. */
export function RollingExecChart({ games, benchmarks }: { games: ResolvedGame[]; benchmarks: ExecutionBenchmarks }) {
  const [metric, setMetric] = useState<ExecMetricKey>("lCancel");
  const [showOpp, setShowOpp] = useState(false);
  const def = ROLLING_METRICS.find((m) => m.key === metric)!;
  const points = useMemo(() => rollingExecutionSeries(games, metric), [games, metric]);
  const benchmarkValues = useMemo(() => {
    const values = new Map<BenchmarkKind, number>();
    for (const style of EXECUTION_BENCHMARK_STYLES) {
      const value = executionBenchmarkValue(benchmarks, style.key, metric);
      if (value !== null) values.set(style.key, value);
    }
    return values;
  }, [benchmarks, metric]);
  const data = useMemo(() => points.map((point) => {
    const row = { ...point } as Record<string, string | number | null>;
    for (const [key, value] of benchmarkValues) row[`benchmark:${key}`] = value;
    return row;
  }), [benchmarkValues, points]);
  // Points are thinned across the whole history, so a tick's game index is no
  // longer its position in the array — look the date up instead of deriving it.
  const dateByIndex = useMemo(() => new Map<number, string>(points.map((p) => [p.index, p.date])), [points]);
  const lines: ExecutionChartLine[] = [
    { key: "value", label: "Me", color: def.color, kind: "mine", connectNulls: true },
    ...(showOpp ? [{ key: "oppValue", label: "Opponents", color: OPP_SERIES_COLOR, kind: "opponent" as const, dash: "5 4", connectNulls: true }] : []),
    ...EXECUTION_BENCHMARK_STYLES.filter(style => benchmarkValues.has(style.key)).map(style => ({
      key: `benchmark:${style.key}`, label: style.label, color: style.color, kind: "reference" as const, dash: style.dash,
    })),
  ];
  const emphasis = useChartEmphasis(lines);
  return (
    <div className="panel">
      <h2>Rolling {ROLLING_WINDOW}-game average</h2>
      <div className="chip-row">
        {ROLLING_METRICS.map((m) => {
          const on = m.key === metric;
          return (
            <button
              key={m.key}
              className={`chip ${on ? "on" : ""}`}
              aria-pressed={on}
              style={on ? { borderColor: m.color } : undefined}
              onClick={() => setMetric(m.key)}
            >
              <span className="dot" style={{ background: m.color, opacity: on ? 1 : 0.35 }} />
              {m.label}
            </button>
          );
        })}
        <button
          className={`chip ${showOpp ? "on" : ""}`}
          aria-pressed={showOpp}
          style={showOpp ? { borderColor: OPP_SERIES_COLOR } : undefined}
          onClick={() => setShowOpp((value) => !value)}
        >
          <span className="dot" style={{ background: OPP_SERIES_COLOR, opacity: showOpp ? 1 : 0.35 }} />
          vs opponents
        </button>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <LineChart className="execution-line-chart" data={data} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
          <CartesianGrid {...gridStyle} />
          {/* Unique game index as the axis key, dates as labels — see L-cancel chart. */}
          <XAxis
            dataKey="index"
            tick={axisStyle}
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            minTickGap={48}
            tickFormatter={(v: number) => dayTick(dateByIndex.get(v))}
          />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} domain={["auto", "auto"]} unit={def.unit} />
          <Tooltip
            {...tooltipStyle}
            labelFormatter={(v, payload) => {
              const d = payload?.[0]?.payload?.date;
              return d ? `Game ${v} — ${dayTick(d)}` : `Game ${v}`;
            }}
            formatter={(v, name) => [`${Number(v).toFixed(1)}${def.unit}`, name]}
          />
          {renderChartLines(lines, emphasis.active)}
        </LineChart>
      </ResponsiveContainer>
      <ExecutionChartLegend lines={lines} emphasis={emphasis} />
      <div className="hint">
        Each point averages the previous {ROLLING_WINDOW} games. The line spans all {games.length.toLocaleString()}{" "}
        games in this filter
        {games.length > MAX_SERIES_POINTS ? `, sampled down to ${MAX_SERIES_POINTS.toLocaleString()} points` : ""}.
      </div>
      <BenchmarkAvailability benchmarks={benchmarks} available={source => benchmarkValues.has(source)} />
    </div>
  );
}

/** Per-game line chart with one chip-selected action at a time. */
export function PerGameMetricChart({
  title,
  games,
  series,
  defaults,
  benchmarks,
  recentActions,
}: {
  title: string;
  games: ResolvedGame[];
  series: SeriesDef[];
  defaults: string[];
  benchmarks: ExecutionBenchmarks;
  recentActions: ReturnType<typeof actionAverages>;
}) {
  const [selected, setSelected] = useState(() => defaults[0] ?? series[0]?.key ?? "");
  const [showOpp, setShowOpp] = useState(false);
  const hasOpp = series.some((s) => s.oppValue);
  const selectedSample = recentActions.rows.find(row => row.key === selected);
  // All metrics (including opponent counterparts) are computed once; the chips only toggle which lines render.
  const rawData = useMemo(
    () =>
      perGameSeries(games, [
        ...series,
        ...series.filter((s) => s.oppValue).map((s) => ({ key: `opp:${s.key}`, value: s.oppValue! })),
      ]),
    [games, series],
  );
  const benchmarkValues = useMemo(() => {
    const values = new Map<string, number>();
    for (const item of series) for (const style of EXECUTION_BENCHMARK_STYLES) {
      const value = actionBenchmarkValue(benchmarks, style.key, item.key);
      if (value !== null) values.set(`benchmark:${style.key}:${item.key}`, value);
    }
    return values;
  }, [benchmarks, series]);
  const data = useMemo(() => rawData.map((point) => {
    const row = { ...point } as Record<string, string | number | null>;
    for (const [key, value] of benchmarkValues) row[key] = value;
    return row;
  }), [benchmarkValues, rawData]);
  // Points are thinned across the whole history, so a tick's game index is no
  // longer its position in the array — look the date up instead of deriving it.
  const dateByIndex = useMemo(() => new Map<number, string>(rawData.map((p) => [p.index, p.date])), [rawData]);
  const lines: ExecutionChartLine[] = series.filter(item => item.key === selected).flatMap(item => [
    { key: item.key, label: item.label, color: item.color, kind: "mine" as const },
    ...(showOpp && item.oppValue ? [{ key: `opp:${item.key}`, label: `${item.label} — opponents`, color: OPP_SERIES_COLOR, kind: "opponent" as const, dash: "5 4" }] : []),
    ...EXECUTION_BENCHMARK_STYLES.filter(style => benchmarkValues.has(`benchmark:${style.key}:${item.key}`)).map(style => ({
      key: `benchmark:${style.key}:${item.key}`, label: `${style.label} · ${item.label}`, color: style.color, kind: "reference" as const, dash: style.dash,
    })),
  ]);
  const emphasis = useChartEmphasis(lines);

  return (
    <div className="panel">
      <h2>{title}</h2>
      <div className="chip-row">
        {series.map((s) => {
          const on = selected === s.key;
          return (
            <button
              key={s.key}
              className={`chip ${on ? "on" : ""}`}
              aria-pressed={on}
              style={on ? { borderColor: s.color } : undefined}
              onClick={() => setSelected(s.key)}
            >
              <span className="dot" style={{ background: s.color, opacity: on ? 1 : 0.35 }} />
              {s.label}
            </button>
          );
        })}
        {hasOpp && (
          <button
            className={`chip ${showOpp ? "on" : ""}`}
            aria-pressed={showOpp}
            style={showOpp ? { borderColor: OPP_SERIES_COLOR } : undefined}
            onClick={() => setShowOpp((v) => !v)}
          >
            <span className="dot" style={{ background: OPP_SERIES_COLOR, opacity: showOpp ? 1 : 0.35 }} />
            vs opponents
          </button>
        )}
      </div>
      <ResponsiveContainer width="100%" height={220}>
          <LineChart className="execution-line-chart" data={data} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
            <CartesianGrid {...gridStyle} />
            {/* Unique game index as the axis key, dates as labels — see L-cancel chart. */}
            <XAxis
              dataKey="index"
              tick={axisStyle}
              tickLine={false}
              axisLine={{ stroke: "var(--line)" }}
              minTickGap={48}
              tickFormatter={(v: number) => dayTick(dateByIndex.get(v))}
            />
            {/* Decimals allowed: these are rolling averages of counts, not counts. */}
            <YAxis tick={axisStyle} tickLine={false} axisLine={false} />
            <Tooltip
              {...tooltipStyle}
              labelFormatter={(v, payload) => {
                const d = payload?.[0]?.payload?.date;
                return d ? `Game ${v} — ${dayTick(d)}` : `Game ${v}`;
              }}
              formatter={(v, name) => [num(Number(v), 1), name]}
            />
            {renderChartLines(lines, emphasis.active)}
          </LineChart>
      </ResponsiveContainer>
      <ExecutionChartLegend lines={lines} emphasis={emphasis} />
      <div className="hint">
        Each point averages measured games within the previous {ROLLING_WINDOW} games. The line spans all {games.length.toLocaleString()}{" "}
        games in this filter
        {games.length > MAX_SERIES_POINTS ? `, sampled down to ${MAX_SERIES_POINTS.toLocaleString()} points` : ""}.
      </div>
      {selected === "ledgedashes" && <div className="hint">
        Latest window: {selectedSample?.covered ?? 0} measured games for you; {selectedSample?.oppCovered ?? 0} for opponents.
        Ledgedashes use ledge analysis; unmeasured games are excluded and an unmeasured window is a gap.
        Counts describe the movement, not invincibility or execution quality.
      </div>}
      <BenchmarkAvailability benchmarks={benchmarks} available={source => benchmarkValues.has(`benchmark:${source}:${selected}`)} />
    </div>
  );
}
