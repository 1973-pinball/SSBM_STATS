import { Fragment, useEffect, useMemo, useState } from "react";
import { LineChart, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { BENCHMARK_LABELS, type BenchmarkMetricRow } from "../lib/benchmarkCohorts";
import { RANKED_TIERS } from "../lib/rankedBenchmarks";
import { hasCurrentStats, type ResolvedGame } from "../lib/types";
import { ROLLING_WINDOW, MAX_SERIES_POINTS, actionImpact, moveTable, moveImpact, moveMetricSeriesMany, opponentMoveLeaders, opponentMoveScouting, hasSpecialMoveAttempts, hasSpecialMoveOutcomes, type MoveMetricKey, type MoveRow } from "../lib/stats";
import { pct, num, int, countNoun } from "../lib/format";
import { charName, moveGroup, moveGroupTracksAttempts, specialMoveId } from "../lib/melee";
import { getSpecialMoveCapability } from "../lib/specialMoves";
import { archiveMoveBenchmark, archiveMoveComparisonGames, archiveMoveSample, communityMoveBenchmark, groupedArchiveMove, localMoveComparisonGames, localMoveMetric, localMoveSample } from "../lib/executionMoveBenchmarks";
import type { ComparisonSource } from "./BenchmarkSourceControl";
import { axisStyle, tooltipStyle, gridStyle, dayTick, OPP_SERIES_COLOR } from "./chartStyle";
import { MatrixScroll } from "./AnalyticsTable";
import { archiveBenchmarkSample, EXECUTION_BENCHMARK_STYLES, useExecutionBenchmarks, type BenchmarkKind, type ExecutionBenchmarks } from "./executionBenchmarks";
import { BenchmarkAvailability, ReferenceScope } from "./ExecutionReferenceNotes";
import { actionRateDifference, actionRateDifferenceStyle, MOVE_METRIC_CHOICES } from "./executionMetrics";
import { renderChartLines, useChartEmphasis, type ExecutionChartLine } from "./executionChartLines";
import { ExecutionChartLegend } from "./ExecutionTrends";

const opponentMetricLabels: Partial<Record<MoveMetricKey, string>> = {
  killsPerGame: "Deaths / game",
  killShare: "Death share",
  avgKillPct: "Avg death %",
  dmgShare: "Damage taken share",
  dmgPerGame: "Damage taken / game",
};

function moveMetricLabel(key: MoveMetricKey, label: string, side: "me" | "opp") {
  return side === "opp" ? opponentMetricLabels[key] ?? label : label;
}

/**
 * Why a move x metric can have nothing to plot without anything being wrong.
 * Named per metric because a bare "no data" reads as a bug otherwise: two of
 * these columns simply are not collected for every move (see MoveAgg).
 */
const MOVE_METRIC_EMPTY: Partial<Record<MoveMetricKey, string>> = {
  attemptsPerGame:
    "Attempts require measured replay frames. Missing or incomplete observations stay unavailable.",
  whiffedPerGame: "Whiffed / Game requires tracked attempts and landed hits.",
  noHitPerGame: "No-hit outcomes require reliable damage attribution. Utility and delayed attacks have attempts only.",
  noHitRate: "No-hit rate needs completed, outcome-tracked special uses. Utility and delayed attacks have attempts only.",
  lCancelPct: "L-cancel only applies to aerials.",
  avgKillPct: "This move hasn't closed a stock in these games.",
};

// No red: it remains reserved for losses and danger throughout the dashboard.
const MOVE_TREND_COLORS = [
  "var(--accent)",
  "#e8b54d",
  "#3fcf8e",
  "#6db3f2",
  "#4fc9c4",
  "#e87fd0",
  "#9adb4f",
  "#f2985e",
];

function archiveMoveOpeningsPerGame(row: BenchmarkMetricRow | null, moveKey: string): number | null {
  if (!row || row.game_count <= 0 || row.metrics.moves === null) return null;
  return (groupedArchiveMove(row, moveKey)?.openings ?? 0) / row.game_count;
}

function archiveMoveOpeningShare(row: BenchmarkMetricRow | null, moveKey: string): number | null {
  if (!row || row.metrics.moves === null) return null;
  const total = Object.values(row.metrics.moves).reduce((sum, move) => sum + move.openings, 0);
  return total > 0 ? (groupedArchiveMove(row, moveKey)?.openings ?? 0) / total : null;
}

function moveBenchmarkValue(
  benchmarks: ExecutionBenchmarks,
  kind: BenchmarkKind,
  moveKey: string,
  metric: MoveMetricKey,
): number | null {
  if (kind === "community") return communityMoveBenchmark(benchmarks.communityMoves, moveKey, metric);
  return archiveMoveBenchmark(benchmarks[kind], moveKey, metric);
}

function hasOpponentMoveMetric(
  games: ResolvedGame[],
  moveKeys: ReadonlySet<string>,
  metric: MoveMetricKey,
): boolean {
  const usesAttempts = metric === "attemptsPerGame" || metric === "whiffedPerGame";
  const hasTrackedAttemptMove = usesAttempts && [...moveKeys].some(moveGroupTracksAttempts);
  for (const game of games) {
    const moves = game.opp.moveStats;
    if (!moves || game.selfMatch) continue;
    if (hasTrackedAttemptMove && ((game.rec.statsVersion ?? 0) >= 1 || Object.entries(moves).some(([moveId, move]) =>
      move.attempts !== undefined && moveGroupTracksAttempts(moveGroup(Number(moveId)).key)))) return true;
    for (const key of moveKeys) {
      const moveId = specialMoveId(key);
      if (moveId === null || !hasSpecialMoveAttempts(game, moves, moveId)) continue;
      if (usesAttempts) return true;
      const special = moves[moveId]!;
      if (hasSpecialMoveOutcomes(game, moves, moveId)) {
        if (metric === "noHitPerGame") return true;
        if (metric === "noHitRate" && special.hitAttempts! + special.noHitAttempts! > 0) return true;
      }
    }
    if (metric === "landedPerGame" || metric === "dmgPerGame" || metric === "killsPerGame") return true;
    for (const [moveId, move] of Object.entries(moves)) {
      const selected = moveKeys.has(moveGroup(Number(moveId)).key);
      if (metric === "dmgShare" && move.damage > 0) return true;
      if (metric === "killShare" && move.kills > 0) return true;
      if (!selected) continue;
      if (metric === "avgDmgPerHit" && move.landed > 0) return true;
      if (metric === "avgKillPct" && move.kills > 0) return true;
      if (metric === "lCancelPct" && (move.lcSuccess ?? 0) + (move.lcFail ?? 0) > 0) return true;
    }
  }
  return false;
}

/**
 * Any cell of the Move effectiveness table, plotted over time. That table is a
 * snapshot of the last ROLLING_WINDOW games; this is the same figure computed
 * over the window ending at every game, so its right edge is that table and
 * the line behind it is how the number got there.
 */
function MoveMetricChart({ games, moves, benchmarks, metric, setMetric, side = "me" }: {
  games: ResolvedGame[];
  moves: MoveRow[];
  benchmarks: ExecutionBenchmarks;
  metric: MoveMetricKey;
  setMetric: (metric: MoveMetricKey) => void;
  side?: "me" | "opp";
}) {
  const [moveKeys, setMoveKeys] = useState<Set<string>>(() => new Set(moves[0] ? [moves[0].key] : []));
  const [showOpp, setShowOpp] = useState(false);
  const hasStaleStats = useMemo(() => games.some((game) => !hasCurrentStats(game.rec)), [games]);
  const isNoHitMetric = metric === "noHitPerGame" || metric === "noHitRate";
  // Filters change which moves exist at all. Preserve selections that remain
  // available and fall back to the top move only when every held key is stale.
  const activeMoves = useMemo(() => {
    const eligible = isNoHitMetric ? moves.filter((move) => specialMoveId(move.key) !== null) : moves;
    const selected = eligible.filter((move) => moveKeys.has(move.key));
    if (selected.length > 0) return selected;
    // A default normal/aerial selection must not leave a no-hit chart empty
    // when a measured special is available. Explicit utility selections remain.
    const measured = isNoHitMetric ? eligible.filter((move) =>
      (metric === "noHitRate" ? move.noHitRate : move.noHitPerGame) !== null) : [];
    return (measured.length > 0 ? measured : eligible).slice(0, 1);
  }, [moves, moveKeys, isNoHitMetric, metric]);
  const def = MOVE_METRIC_CHOICES.find((m) => m.key === metric)!;
  const metricLabel = moveMetricLabel(metric, def.label, side);
  const points = useMemo(
    () => moveMetricSeriesMany(games, activeMoves.map((move) => move.key), metric, ROLLING_WINDOW, MAX_SERIES_POINTS, side),
    [games, activeMoves, metric, side],
  );
  const hasOpponentMoveData = useMemo(
    () => side === "me" && hasOpponentMoveMetric(games, new Set(activeMoves.map((move) => move.key)), metric),
    [activeMoves, games, metric, side],
  );
  useEffect(() => {
    if (!hasOpponentMoveData) setShowOpp(false);
  }, [hasOpponentMoveData]);
  const opponentPoints = useMemo(
    () => showOpp && hasOpponentMoveData
      ? moveMetricSeriesMany(games, activeMoves.map((move) => move.key), metric, ROLLING_WINDOW, MAX_SERIES_POINTS, "opp")
      : [],
    [activeMoves, games, hasOpponentMoveData, metric, showOpp],
  );
  const benchmarkValues = useMemo(() => {
    const values = new Map<string, number>();
    for (let index = 0; index < activeMoves.length; index++) {
      const move = activeMoves[index]!;
      for (const style of EXECUTION_BENCHMARK_STYLES) {
        const value = moveBenchmarkValue(benchmarks, style.key, move.key, metric);
        if (value !== null) values.set(`benchmark:${style.key}:move-${index}`, value);
      }
    }
    return values;
  }, [activeMoves, benchmarks, metric]);
  const data = useMemo(
    () => points.map((point, pointIndex) => {
      const row: Record<string, string | number | null> = { index: point.index, date: point.date };
      for (let i = 0; i < activeMoves.length; i++) row[`move-${i}`] = point.values[i] ?? null;
      const opponentPoint = opponentPoints[pointIndex];
      for (let i = 0; i < activeMoves.length; i++) row[`opp-move-${i}`] = opponentPoint?.values[i] ?? null;
      for (const [key, value] of benchmarkValues) row[key] = value;
      return row;
    }),
    [activeMoves, benchmarkValues, opponentPoints, points],
  );
  // Points are thinned across the whole history, so a tick's game index is no
  // longer its position in the array — look the date up instead of deriving it.
  const dateByIndex = useMemo(() => new Map<number, string>(points.map((p) => [p.index, p.date])), [points]);
  const hasData = points.some((point) => point.values.some((value) => value !== null));
  const opponent = benchmarks.opponentCharacterId === null ? "all opponent characters" : charName(benchmarks.opponentCharacterId);
  const lines: ExecutionChartLine[] = activeMoves.flatMap((move, index) => [
    { key: `move-${index}`, label: side === "opp" ? `${charName(benchmarks.characterId!)} ${move.label}` : move.label, color: MOVE_TREND_COLORS[index % MOVE_TREND_COLORS.length]!, kind: "mine" as const, connectNulls: true },
    ...(showOpp ? [{ key: `opp-move-${index}`, label: `${move.label} — ${opponent}`, color: OPP_SERIES_COLOR, kind: "opponent" as const, dash: "5 4", connectNulls: true }] : []),
    ...EXECUTION_BENCHMARK_STYLES.filter(style => benchmarkValues.has(`benchmark:${style.key}:move-${index}`)).map(style => ({
      key: `benchmark:${style.key}:move-${index}`, label: `${style.label} · ${move.label}`, color: style.color, kind: "reference" as const, dash: style.dash,
    })),
  ]);
  const emphasis = useChartEmphasis(lines);
  const moveSummary = activeMoves.length === 1
    ? activeMoves[0]!.label
    : `${activeMoves.length} moves selected`;
  const toggleMove = (key: string) => {
    setMoveKeys(() => {
      // Base the update on the effective selection so the fallback move stays
      // selected when a second line is added after filters changed.
      const next = new Set(activeMoves.map((move) => move.key));
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };
  return (
    <div className="panel">
      <div className="panel-heading-row">
        <div>
          <h2 className="panel-title">Move trend — {ROLLING_WINDOW}-game rolling average</h2>
          {side === "me" && <button type="button"
            className={`chip move-trend-opponent ${showOpp ? "on" : ""}`}
            aria-pressed={showOpp}
            disabled={!hasOpponentMoveData}
            title={hasOpponentMoveData ? undefined : "Opponent move data is not available in these games"}
            style={showOpp ? { borderColor: OPP_SERIES_COLOR } : undefined}
            onClick={() => setShowOpp((value) => !value)}
          >
            <span className="dot" style={{ background: OPP_SERIES_COLOR, opacity: showOpp ? 1 : 0.35 }} />
            vs {opponent}
          </button>}
        </div>
        <div className="panel-controls">
          <div className="panel-control">
            <span>Moves</span>
            {moves.length === 0 ? (
              <button type="button" className="move-picker-empty" disabled>No move data</button>
            ) : (
              <details className="move-picker">
                <summary aria-label={`Moves: ${moveSummary}`}>
                  <span>{moveSummary}</span><span className="move-picker-chevron" aria-hidden="true">▾</span>
                </summary>
                <div className="move-picker-menu">
                  {moves.filter((move) => !isNoHitMetric || specialMoveId(move.key) !== null).map((move) => {
                    const checked = activeMoves.some((active) => active.key === move.key);
                    return (
                      <label className="move-picker-option" key={move.key}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={checked && activeMoves.length === 1}
                          onChange={() => toggleMove(move.key)}
                        />
                        <span>{move.label}</span>
                      </label>
                    );
                  })}
                </div>
              </details>
            )}
          </div>
          <label>
            Metric
            <select value={metric} onChange={(e) => setMetric(e.target.value as MoveMetricKey)}>
              {MOVE_METRIC_CHOICES.map((m) => (
                <option key={m.key} value={m.key}>{moveMetricLabel(m.key, m.label, side)}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {activeMoves.length === 0 ? (
        <div className="empty-note">
          No per-move data is available in these games.
          {hasStaleStats && <> Older measurements update automatically when their replay files are accessible.</>}
        </div>
      ) : !hasData ? (
        <div className="empty-note">
          Nothing to plot for the selected {activeMoves.length === 1 ? "move" : "moves"} — {metricLabel}.{" "}
          {MOVE_METRIC_EMPTY[metric] ?? "Those moves don't land in these games."}
        </div>
      ) : (
        <>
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
                formatter={(v, name) => [`${num(Number(v), def.digits)}${def.unit}`, `${String(name)} — ${metricLabel}`]}
              />
              {renderChartLines(lines, emphasis.active)}
            </LineChart>
          </ResponsiveContainer>
          <ExecutionChartLegend lines={lines} emphasis={emphasis} />
          <div className="hint">
            {metricLabel} over the previous {ROLLING_WINDOW} games, across all{" "}
            {games.length.toLocaleString()} games in this filter
            {games.length > MAX_SERIES_POINTS ? `, sampled down to ${MAX_SERIES_POINTS.toLocaleString()} points` : ""}.
          </div>
          <BenchmarkAvailability benchmarks={benchmarks} context="one or more selected moves in this filter" available={source => activeMoves.every((_move, index) => benchmarkValues.has(`benchmark:${source}:move-${index}`))} />
          <details className="hint execution-chart-method">
            <summary>Move measurements</summary>
            <p>The last point matches the Move effectiveness table below.
            Attempted/game reaches zero in measured windows with zero initiations. Gaps mean the selected metric is
            unavailable, such as initiation counts for throws or outcomes for utility specials. SSBMStats Community move rates are approximate because
            public game counts are privacy-rounded; damage and kill shares cover published move rows.
            </p>
          </details>
        </>
      )}
      {activeMoves.length > 0 && hasStaleStats && <div className="hint">Some cached replays use older statistics. They update automatically when their replay files are accessible.</div>}
      {isNoHitMetric && benchmarks.characterId !== null && activeMoves.map((move) => {
        const moveId = specialMoveId(move.key);
        const reason = moveId === null ? null : getSpecialMoveCapability(benchmarks.characterId!, moveId).reason;
        return reason ? <div className="hint" key={move.key}>{move.label}: {reason}</div> : null;
      })}
    </div>
  );
}

type MoveAnalysisProps = {
  games: ResolvedGame[];
  recentGames: ResolvedGame[];
  metric: MoveMetricKey;
  setMetric: (metric: MoveMetricKey) => void;
};

export function OpponentMoveAnalysis({ demoGames, attackerId, defenderId, stageId, comparisonSource, ...props }: MoveAnalysisProps & {
  demoGames?: ResolvedGame[];
  attackerId: number;
  defenderId: number | null;
  stageId: number | null;
  comparisonSource: ComparisonSource;
}) {
  const benchmarks = useExecutionBenchmarks(props.games.length > 0, demoGames, attackerId, defenderId, stageId);
  return <MoveAnalysis {...props} side="opp" benchmarks={{ ...benchmarks, comparisonSource }} />;
}

export function MoveAnalysis({ games, recentGames, benchmarks, metric, setMetric, side = "me" }: MoveAnalysisProps & {
  benchmarks: ExecutionBenchmarks;
  side?: "me" | "opp";
}) {
  const chartMoves = useMemo(() => {
    const { rows } = moveTable(games, side);
    return side === "opp" ? rows.sort((a, b) => b.kills - a.kills || b.damage - a.damage) : rows;
  }, [games, side]);
  const recent = useMemo(() => moveTable(recentGames, side), [recentGames, side]);
  const references = { ...benchmarks, ...benchmarks.rankedMoves };
  return <>
    {side === "opp" && <OpponentMoveSummary recent={recent} windowGames={recentGames.length} characterId={benchmarks.characterId!} />}
    {games.length >= 2 && <MoveMetricChart games={games} moves={chartMoves} benchmarks={references} metric={metric} setMetric={setMetric} side={side} />}
    <MovesSection games={games} recent={recent} benchmarks={references} metric={metric} setMetric={setMetric} side={side} />
  </>;
}

type MoveLeaders = ReturnType<typeof opponentMoveLeaders>;

function MoveLeaderList({ moves }: { moves: readonly (MoveLeaders["openings"][number] | MoveLeaders["finishers"][number])[] }) {
  if (moves.length === 0) return <>—</>;
  return <ul className="move-leader-list">{moves.map(move => <li key={move.label}>
    {move.label} <span className="sample-note">{pct(move.share, 0)} ({move.count})
      {"avgDeathPct" in move && move.avgDeathPct !== null && ` · avg death ${num(move.avgDeathPct, 0)}%`}
    </span>
  </li>)}</ul>;
}

export function OpponentScouting({ recentGames, onSelect }: { recentGames: ResolvedGame[]; onSelect: (id: number) => void }) {
  const rows = useMemo(() => opponentMoveScouting(recentGames), [recentGames]);
  return <div className="panel">
    <h2>How opponents open you up and take stocks</h2>
    <p className="hint">Grouped by opponent character within your {countNoun(recentGames.length, "latest filtered game")}. Select a character to see up to {ROLLING_WINDOW} recent games against them within your other filters.</p>
    {rows.length === 0 ? <div className="empty-note">No opponent games in this window.</div> : <MatrixScroll label="Opponent openings and finishers"><table>
      <thead><tr><th>Opponent character</th><th className="data">Measured games</th><th>Top openings</th><th>Top finishers</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.characterId}>
        <th scope="row"><button type="button" className="chip" onClick={() => onSelect(row.characterId)} aria-label={`Filter to ${charName(row.characterId)} and show their moves`}>{charName(row.characterId)}</button></th>
        <td className="data">{row.covered} of {row.games}{row.covered < 10 && <span className="sample-note">{row.covered > 0 ? "Small sample" : "No move data"}</span>}</td>
        <td><MoveLeaderList moves={row.openings} /></td>
        <td><MoveLeaderList moves={row.finishers} /></td>
      </tr>)}</tbody>
    </table></MatrixScroll>}
    <p className="hint">Shares use recorded openings or move-attributed KOs for that character. Grab follow-ups group openings whose first recorded hit was a throw or pummel.</p>
  </div>;
}

function OpponentMoveSummary({ recent, windowGames, characterId }: { recent: ReturnType<typeof moveTable>; windowGames: number; characterId: number }) {
  const leaders = useMemo(() => opponentMoveLeaders(recent.rows), [recent.rows]);
  return <div className="panel">
    <h2>{charName(characterId)} offense against you</h2>
    <p className="hint">{recent.covered} of {countNoun(windowGames, "recent filtered game")} measured.</p>
    {recent.covered === 0 ? <div className="empty-note">No opponent move data in this window.</div> : <div className="move-scouting-summary">
      <div><h3 className="table-subhead">Top openings</h3><MoveLeaderList moves={leaders.openings} /></div>
      <div><h3 className="table-subhead">Top finishers</h3><MoveLeaderList moves={leaders.finishers} /></div>
    </div>}
    <p className="hint">Grab follow-ups group openings whose first recorded hit was a throw or pummel.</p>
  </div>;
}

function MovesSection({
  games,
  recent,
  benchmarks,
  metric,
  setMetric,
  side = "me",
}: {
  games: ResolvedGame[];
  recent: ReturnType<typeof moveTable>;
  benchmarks: ExecutionBenchmarks;
  metric: MoveMetricKey;
  setMetric: (metric: MoveMetricKey) => void;
  side?: "me" | "opp";
}) {
  const opponentOffense = side === "opp";
  const comparisonSource = benchmarks.comparisonSource ?? "master";
  type OpeningSortKey = "diamond" | "master" | "openings" | "tournament" | "pro" | "share" | "tournamentShare" | "damage";
  const [minOpeningShareInput, setMinOpeningShareInput] = useState("3");
  const [minDamageShareInput, setMinDamageShareInput] = useState("2");
  const [moveFocus, setMoveFocus] = useState("all");
  const [openingSortKey, setOpeningSortKey] = useState<OpeningSortKey | null>(null);
  const hasStaleStats = useMemo(() => games.some((game) => !hasCurrentStats(game.rec)), [games]);
  const openingShareValue = Number(minOpeningShareInput);
  const minOpeningShare = minOpeningShareInput.trim() !== "" && Number.isFinite(openingShareValue)
    ? Math.min(100, Math.max(0, Math.round(openingShareValue * 10) / 10))
    : 3;
  const visibleOpeningRows = useMemo(
    () => {
      const rows = recent.rows
        .filter((row) => row.openings > 0 && (row.openingShare ?? 0) * 100 >= minOpeningShare);
      const originalOrder = (a: MoveRow, b: MoveRow) => b.openings - a.openings;
      if (openingSortKey === null) return rows.sort(originalOrder);
      const value = (row: MoveRow): number | null => {
        if (openingSortKey === "openings") return recent.covered > 0 ? row.openings / recent.covered : null;
        if (openingSortKey === "diamond") return archiveMoveOpeningsPerGame(benchmarks.diamond, row.key);
        if (openingSortKey === "master") return archiveMoveOpeningsPerGame(benchmarks.master, row.key);
        if (openingSortKey === "tournament") return archiveMoveOpeningsPerGame(benchmarks.tournament, row.key);
        if (openingSortKey === "pro") return archiveMoveOpeningsPerGame(benchmarks.pro, row.key);
        if (openingSortKey === "share") return row.openingShare;
        if (openingSortKey === "tournamentShare") return archiveMoveOpeningShare(benchmarks.tournament, row.key);
        return row.dmgPerOpening;
      };
      return rows.sort((a, b) => {
        const aValue = value(a);
        const bValue = value(b);
        if (aValue === null) return bValue === null ? originalOrder(a, b) : 1;
        if (bValue === null) return -1;
        return bValue - aValue || originalOrder(a, b);
      });
    },
    [benchmarks.diamond, benchmarks.master, benchmarks.pro, benchmarks.tournament, minOpeningShare, openingSortKey, recent.covered, recent.rows],
  );
  const damageShareValue = Number(minDamageShareInput);
  const minDamageShare = minDamageShareInput.trim() !== "" && Number.isFinite(damageShareValue)
    ? Math.min(100, Math.max(0, Math.round(damageShareValue * 10) / 10))
    : 2;
  const finishingMetric = metric === "killsPerGame" || metric === "killShare" || metric === "avgKillPct";
  const applyDamageMinimum = moveFocus === "all" && (!opponentOffense || !finishingMetric)
    && metric !== "noHitPerGame" && metric !== "noHitRate";
  const visibleEffectivenessRows = useMemo(() => {
    const rows = recent.rows.filter((row) => {
      if (specialMoveId(moveFocus) !== null && row.key !== moveFocus) return false;
      if (metric === "noHitPerGame" || metric === "noHitRate" || moveFocus === "specials") return specialMoveId(row.key) !== null;
      if (specialMoveId(moveFocus) !== null) return true;
      if (opponentOffense && finishingMetric) return row.kills > 0;
      if ((metric === "attemptsPerGame" || metric === "whiffedPerGame") && (row.attempts ?? 0) > 0) return true;
      return (row.dmgShare ?? 0) * 100 >= minDamageShare;
    });
    if (opponentOffense && finishingMetric) rows.sort((a, b) => b.kills - a.kills || a.label.localeCompare(b.label));
    return rows;
  }, [recent.rows, minDamageShare, moveFocus, metric, opponentOffense, finishingMetric]);
  const metricDef = MOVE_METRIC_CHOICES.find((choice) => choice.key === metric)!;
  const metricLabel = moveMetricLabel(metric, metricDef.label, side);
  const focusedSpecialId = specialMoveId(moveFocus);
  const specialOutcomeReason = benchmarks.characterId === null || focusedSpecialId === null
    ? null : getSpecialMoveCapability(benchmarks.characterId, focusedSpecialId).reason;
  const formatMoveMetric = (value: number | null) => value === null ? "—" : `${num(value, metricDef.digits)}${metricDef.unit}`;
  if (recent.rows.length === 0) {
    return (
      <div className="panel">
        <h2>Moves</h2>
        <div className="empty-note">
          {recent.covered === 0 ? "No per-move data is available in this window." : "No moves were recorded in this window."}
          {hasStaleStats && <> Older measurements update automatically when their replay files are accessible.</>}
        </div>
      </div>
    );
  }
  const openingSortableHeader = (key: OpeningSortKey, label: string, sampleNote?: string) => {
    const active = openingSortKey === key;
    return (
      <th className={`metric-sortable data${active ? " active" : ""}`} aria-sort={active ? "descending" : "none"}>
        <button
          type="button"
          title={active ? `Clear ${label} sorting` : `Sort by ${label}, highest first`}
          aria-label={active ? `Clear ${label} sorting` : `Sort by ${label}, highest first`}
          onClick={() => setOpeningSortKey((previous) => previous === key ? null : key)}
        >
          {label}<span aria-hidden="true">{active ? "▼" : "↕"}</span>
        </button>
        {sampleNote && <span className="sample-note">{sampleNote}</span>}
      </th>
    );
  };
  return (
    <>
      <div className="panel">
        <div className="panel-heading-row">
          <h2 className="panel-title">Move effectiveness (past {recent.covered.toLocaleString()} games)</h2>
          <div className="panel-controls">
            <label>
              Compare metric
              <select value={metric} onChange={(e) => setMetric(e.target.value as MoveMetricKey)}>
                {MOVE_METRIC_CHOICES.map((choice) => (
                  <option key={choice.key} value={choice.key}>{moveMetricLabel(choice.key, choice.label, side)}</option>
                ))}
              </select>
            </label>
            <label>
              Moves
              <select value={moveFocus} onChange={(e) => setMoveFocus(e.target.value)}>
                <option value="all">All moves</option>
                <option value="specials">Special moves</option>
                <option value="neutral-b">Neutral B</option>
                <option value="side-b">Side B</option>
                <option value="up-b">Up B</option>
                <option value="down-b">Down B</option>
              </select>
            </label>
            {!(opponentOffense && finishingMetric) && <label>
              Minimum damage share
              <span className="number-suffix">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  inputMode="decimal"
                  disabled={!applyDamageMinimum}
                  value={minDamageShareInput}
                  onChange={(e) => setMinDamageShareInput(e.target.value)}
                  onBlur={() => setMinDamageShareInput(String(minDamageShare))}
                />
                <span aria-hidden="true">%</span>
              </span>
            </label>}
          </div>
        </div>
        <ReferenceScope benchmarks={benchmarks} />
        <MatrixScroll label="Move effectiveness comparisons"><table>
          <thead>
            <tr>
              <th>Move</th>
              <th className="data metric-header-wrap">{opponentOffense ? `${charName(benchmarks.characterId!)} against you` : benchmarks.characterId === null ? "You · all your characters" : `You as ${charName(benchmarks.characterId)}`}<span className="sample-note">{metricLabel}</span></th>
              {RANKED_TIERS.map(tier => <th key={tier} className="data metric-header-wrap">{BENCHMARK_LABELS[tier]}<span className="sample-note">{archiveBenchmarkSample(benchmarks[tier])}</span></th>)}
              <th className="data metric-header-wrap">{BENCHMARK_LABELS.community}<span className="sample-note">All defenders</span></th>
              <th className="data metric-header-wrap">{BENCHMARK_LABELS.tournament}<span className="sample-note">{archiveBenchmarkSample(benchmarks.tournament)}</span></th>
              <th className="data metric-header-wrap">{BENCHMARK_LABELS.pro}<span className="sample-note">{archiveBenchmarkSample(benchmarks.pro, true)}</span></th>
              <th className="data">{opponentOffense ? "Damage taken share" : "My damage share"}</th>
              <th className="data">{opponentOffense ? "Deaths" : "My kill share"}</th>
              <th className="data">{opponentOffense ? "Opponent L-cancel" : "My L-cancel"}</th>
            </tr>
          </thead>
          <tbody>
            {visibleEffectivenessRows.map((r) => {
              const mine = localMoveMetric(r, metric, recent.covered);
              const tournamentValue = archiveMoveBenchmark(benchmarks.tournament, r.key, metric);
              const comparisonValue = archiveMoveBenchmark(benchmarks[comparisonSource], r.key, metric);
              const comparisonGames = archiveMoveComparisonGames(benchmarks[comparisonSource], r.key, metric);
              const comparisonLabel = BENCHMARK_LABELS[comparisonSource];
              const difference = mine === null
                ? null
                : actionRateDifference(mine, comparisonValue, localMoveComparisonGames(r, metric, recent.covered), comparisonGames);
              const localValue = formatMoveMetric(mine);
              const specialId = specialMoveId(r.key);
              const outcomeReason = benchmarks.characterId === null || specialId === null
                ? undefined : getSpecialMoveCapability(benchmarks.characterId, specialId).reason ?? undefined;
              return (
                <tr key={r.key}>
                  <td title={outcomeReason}>{r.label}</td>
                  <td
                    className={`data ${difference ? `community-diff-${difference.direction}` : ""}`}
                    style={actionRateDifferenceStyle(difference)}
                    title={difference ? `${difference.direction === "above" ? "Higher than" : "Lower than"} the ${comparisonLabel} archive benchmark; highlight intensity reflects the size of the difference` : undefined}
                    aria-label={difference ? `${localValue}, ${difference.direction === "above" ? "higher" : "lower"} than the ${comparisonLabel} archive benchmark` : undefined}
                  >
                    {localValue}
                    {localMoveSample(r, metric) && <span className="sample-note">{localMoveSample(r, metric)}</span>}
                    {difference && <span className="community-diff-cue" aria-hidden="true">{difference.direction === "above" ? "▲" : "▼"}</span>}
                  </td>
                  {RANKED_TIERS.map(tier => <td className="data" key={tier}>{formatMoveMetric(archiveMoveBenchmark(benchmarks[tier], r.key, metric))}{archiveMoveSample(benchmarks[tier], r.key, metric) && <span className="sample-note">{archiveMoveSample(benchmarks[tier], r.key, metric)}</span>}</td>)}
                  <td className="data">{formatMoveMetric(communityMoveBenchmark(benchmarks.communityMoves, r.key, metric))}</td>
                  <td className="data">{formatMoveMetric(tournamentValue)}{archiveMoveSample(benchmarks.tournament, r.key, metric) && <span className="sample-note">{archiveMoveSample(benchmarks.tournament, r.key, metric)}</span>}</td>
                  <td className="data">{formatMoveMetric(archiveMoveBenchmark(benchmarks.pro, r.key, metric))}{archiveMoveSample(benchmarks.pro, r.key, metric) && <span className="sample-note">{archiveMoveSample(benchmarks.pro, r.key, metric)}</span>}</td>
                  <td className="data">{pct(r.dmgShare, 0)}</td>
                  <td className="data">{opponentOffense ? int(r.kills) : pct(r.killShare, 0)}</td>
                  <td className="data" title={r.lCancelAttempts ? `${r.lCancelAttempts.toLocaleString()} attempts` : undefined}>
                    {pct(r.lCancelPct)}
                    {r.lCancelAttempts > 0 && <span className="sample-note">{r.lCancelAttempts.toLocaleString()} att.</span>}
                  </td>
                </tr>
              );
            })}
            {visibleEffectivenessRows.length === 0 && (
              <tr><td colSpan={10} className="empty-note">
                {applyDamageMinimum ? "No moves meet this damage-share minimum. Lower the minimum to show more moves."
                  : opponentOffense && finishingMetric && moveFocus === "all" ? "No move-attributed deaths in this window."
                    : "No move data in this window for this selection."}
              </td></tr>
            )}
          </tbody>
        </table></MatrixScroll>
        {metric === "attemptsPerGame" && <div className="hint">Activation counts use measured games across normals, aerials, and all four special directions. Unsupported copied moves, form changes, or missing frames remain unavailable. SSBMStats Community does not publish special attempts.</div>}
        {metric === "whiffedPerGame" && <div className="hint">Whiffed / Game = Attempts / game − Landed / game. Landed counts hits, so multi-hit moves can produce negative values. Each rate uses its available measured games.</div>}
        {(metric === "noHitPerGame" || metric === "noHitRate") && <div className="hint">No-hit counts completed special uses with no opponent damage, including shields and defensive uses; it is not a verified whiff rate. Incomplete uses are excluded. Utility and delayed attacks have attempts only. SSBMStats Community does not publish outcomes.</div>}
        {hasStaleStats && <div className="hint">Some cached replays use older statistics. They update automatically when their replay files are accessible.</div>}
        {(metric === "noHitPerGame" || metric === "noHitRate") && specialOutcomeReason && <div className="hint">{charName(benchmarks.characterId!)}: {specialOutcomeReason}</div>}
        <div className="hint">
          {countNoun(recent.covered, "measured game")}. The selected measure also updates the move trend.
          Highlight intensity shows the size of the difference from {BENCHMARK_LABELS[comparisonSource]}.
          SSBMStats Community uses privacy-rounded game counts and published move rows.
          {metric === "lCancelPct" && " L-cancel includes whiffed landings; the headline also corrects for edge-cancels."}
          {applyDamageMinimum && ` The damage-share minimum is ${minDamageShare}%, with tracked attempts retained.`}
          {opponentOffense && finishingMetric && " Death statistics use move-attributed stock losses."}
        </div>
      </div>

      <div className="panel">
        <div className="panel-heading-row">
          <h2 className="panel-title">{opponentOffense ? "Openings — how opponents start offense against you" : "Openings — which move starts your offense"} (past {recent.covered.toLocaleString()} games)</h2>
          <div className="panel-controls">
            <label>
              Minimum opening share
              <span className="number-suffix">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  inputMode="decimal"
                  value={minOpeningShareInput}
                  onChange={(e) => setMinOpeningShareInput(e.target.value)}
                  onBlur={() => setMinOpeningShareInput(String(minOpeningShare))}
                />
                <span aria-hidden="true">%</span>
              </span>
            </label>
          </div>
        </div>
        <ReferenceScope benchmarks={benchmarks} includeCommunity={false} />
        <MatrixScroll label="Opening rate comparisons"><table>
          <thead>
            <tr>
              <th>Move</th>
              {openingSortableHeader("openings", opponentOffense ? "Openings against you / game" : "Openings / game")}
              {RANKED_TIERS.map(tier => <Fragment key={tier}>{openingSortableHeader(tier, BENCHMARK_LABELS[tier] + " / game", archiveBenchmarkSample(benchmarks[tier]))}</Fragment>)}
              {openingSortableHeader("tournament", "Tournament / game", archiveBenchmarkSample(benchmarks.tournament))}
              {openingSortableHeader("pro", BENCHMARK_LABELS.pro + " / game", archiveBenchmarkSample(benchmarks.pro, true))}
              {openingSortableHeader("share", opponentOffense ? "Share of openings against you" : "My share % of openings")}
              {openingSortableHeader("tournamentShare", "Tournament share % of openings", archiveBenchmarkSample(benchmarks.tournament))}
              {openingSortableHeader("damage", opponentOffense ? "Damage taken / opening" : "My damage per opening")}
            </tr>
          </thead>
          <tbody>
            {visibleOpeningRows.map((r) => {
              const mine = recent.covered ? r.openings / recent.covered : 0;
              const tournamentRate = archiveMoveOpeningsPerGame(benchmarks.tournament, r.key);
              const comparisonRate = archiveMoveOpeningsPerGame(benchmarks[comparisonSource], r.key);
              const comparisonGames = benchmarks[comparisonSource]?.game_count ?? 0;
              const comparisonLabel = BENCHMARK_LABELS[comparisonSource];
              const difference = actionRateDifference(mine, comparisonRate, recent.covered, comparisonGames);
              const localValue = num(mine, 1);
              return (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td
                    className={`data ${difference ? `community-diff-${difference.direction}` : ""}`}
                    style={actionRateDifferenceStyle(difference)}
                    title={difference ? `${difference.direction === "above" ? "Higher than" : "Lower than"} the ${comparisonLabel} archive benchmark; highlight intensity reflects the size of the difference` : undefined}
                    aria-label={difference ? `${localValue}, ${difference.direction === "above" ? "higher" : "lower"} than the ${comparisonLabel} archive benchmark` : undefined}
                  >
                    {localValue}
                    {difference && <span className="community-diff-cue" aria-hidden="true">{difference.direction === "above" ? "▲" : "▼"}</span>}
                  </td>
                  {RANKED_TIERS.map(tier => <td className="data" key={tier}>{num(archiveMoveOpeningsPerGame(benchmarks[tier], r.key), 1)}</td>)}
                  <td className="data">{num(tournamentRate, 1)}</td>
                  <td className="data">{num(archiveMoveOpeningsPerGame(benchmarks.pro, r.key), 1)}</td>
                  <td className="data">{pct(r.openingShare, 0)}</td>
                  <td className="data">{pct(archiveMoveOpeningShare(benchmarks.tournament, r.key), 0)}</td>
                  <td className="data">{num(r.dmgPerOpening, 1)}</td>
                </tr>
              );
            })}
            {visibleOpeningRows.length === 0 && <tr><td colSpan={9} className="empty-note">No openings meet this minimum in the current window.</td></tr>}
          </tbody>
        </table></MatrixScroll>
        <div className="hint">
          Openers use the first damaging move in each recorded conversion. The table shows moves that account for at least {minOpeningShare}% of those openings.
          A dash indicates an unavailable measurement.
        </div>
      </div>
    </>
  );
}

export function MoveImpactPanel({ games }: { games: ResolvedGame[] }) {
  const [minMoveUsageInput, setMinMoveUsageInput] = useState("3");
  const minMoveUsage = Math.min(100, Math.max(1, Math.round(Number(minMoveUsageInput) || 1)));
  const impact = useMemo(() => [...moveImpact(games), ...actionImpact(games)].sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0)), [games]);
  const visibleImpact = impact.filter((row) => row.usageKind === "perMinute" || row.avgShare * 100 >= minMoveUsage);
  if (impact.length === 0) return null;
  const deltaColor = (d: number | null) => (d === null ? undefined : { color: d >= 0 ? "#3fcf8e" : "#f0564f" });
  return (
        <div className="panel">
          <div className="panel-heading-row">
            <h2 className="panel-title">Move impact — volume vs wins</h2>
            <div className="panel-controls">
              <label>
                Minimum move usage
                <span className="number-suffix">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    inputMode="numeric"
                    value={minMoveUsageInput}
                    onChange={(e) => setMinMoveUsageInput(e.target.value)}
                    onBlur={() => setMinMoveUsageInput(String(minMoveUsage))}
                  />
                  <span aria-hidden="true">%</span>
                </span>
              </label>
            </div>
          </div>
          <MatrixScroll label="Move impact"><table>
            <thead>
              <tr>
                <th>Move / action</th>
                <th className="data">Usage</th>
                <th className="data">WR when heavy</th>
                <th className="data">WR when light</th>
                <th className="data">Heavy − light</th>
              </tr>
            </thead>
            <tbody>
              {visibleImpact.map((r) => (
                <tr key={r.key} style={r.avgShare < 0.02 && r.usageKind !== "perMinute" ? { opacity: 0.55 } : undefined}>
                  <td>
                    {r.label}
                    {r.usageKind === "perMinute" && <span className="tag" style={{ marginLeft: 6 }}>action</span>}
                  </td>
                  <td className="data">{r.usageKind === "perMinute" ? `${num(r.avgShare, 1)}/min` : pct(r.avgShare, 1)}</td>
                  <td className="data">{pct(r.winRateHigh)}</td>
                  <td className="data">{pct(r.winRateLow)}</td>
                  <td className="data" style={deltaColor(r.delta)}>
                    {r.delta !== null ? `${r.delta >= 0 ? "+" : ""}${num(r.delta * 100, 1)} pp` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></MatrixScroll>
          <div className="hint">
            Move usage is that move's share of your landed hits that game (so "winners land more of everything" doesn't
            skew it); action usage is the count per minute of game time. Games are median-split into heavy vs light
            usage and the win rates compared. Red rows near the top are habits that swell in games you lose — a
            practice lead, not proof. Move rows below {minMoveUsage}% usage are hidden; action rows use /min and are
            never filtered by this control. Visible moves under 2% are faded because their deltas run noisy.
          </div>
        </div>
  );
}
