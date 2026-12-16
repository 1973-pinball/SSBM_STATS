import { BENCHMARK_LABELS, type BenchmarkMetricRow } from "../lib/benchmarkCohorts";
import { RANKED_TIERS, rankedMetricRow, useRankedBenchmarks, type RankedBenchmarkState } from "../lib/rankedBenchmarks";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import type { Account, ActionCounts, GameRecord, PlayerSide, ResolvedGame } from "../lib/types";
import { ACTION_LABELS, codeShort, hasCurrentStats } from "../lib/types";
import { matchupMatrix, byStage, byOpponent, byOppCharacter, computeSets, setsSummary, executionSummary, rollingExecutionSeries, ROLLING_WINDOW, MAX_SERIES_POINTS, actionAverages, actionImpact, moveTable, moveImpact, moveMetricSeriesMany, opponentMoveLeaders, opponentMoveScouting, stockTimingSummary, neutralSummary, perGameSeries, stageCharMatrix, hasSpecialMoveAttempts, hasSpecialMoveOutcomes, ledgedashCount } from "../lib/stats";
import type { ExecMetricKey, ExecutionSummary, GameSet, MatchupCell, MoveMetricKey, MoveRow, SetsSummary } from "../lib/stats";
import { pct, num, int, shortDate, duration, winRateColor, countNoun } from "../lib/format";
import { charName, moveGroup, moveGroupTracksAttempts, specialMoveId, stageName } from "../lib/melee";
import { getSpecialMoveCapability } from "../lib/specialMoves";
import { Kpi } from "./Kpi";
import { RankedBenchmarkSource } from "./RankedBenchmarkSource";
import { BenchmarkSourceControl, type ComparisonSource } from "./BenchmarkSourceControl";
import "./Views.css";
import { Interactions } from "./Interactions";
import { axisStyle, tooltipStyle, gridStyle, dayTick, OPP_SERIES_COLOR } from "./chartStyle";
import { activateOnKey } from "../lib/a11y";
import { demoCommunitySnapshot, fetchCommunitySnapshot, type CommunityBenchmarkRow, type CommunityExecutionRow, type CommunityMoveRow } from "../lib/community";
import { archiveMoveBenchmark, archiveMoveComparisonGames, archiveMoveSample, communityMoveBenchmark, groupedArchiveMove, localMoveComparisonGames, localMoveMetric, localMoveSample } from "../lib/executionMoveBenchmarks";
import {
  fetchArchiveCommunityBenchmarks,
  fetchArchiveProAggregateAtlasRows,
  fetchLatestArchiveDataset,
  type ArchiveRollup,
} from "../lib/publicArchive";

/**
 * A horizontally scrolling win-rate grid with a second scrollbar above it.
 *
 * A full roster is 26 columns, so the grid overflows on any normal window —
 * and the only handle for the columns off the right edge sat under the last
 * row, which is the far corner of the panel from where you're reading. The
 * strip above is an empty div the same width as the grid; the two scroll
 * positions are kept in sync in both directions, so either bar drives.
 * It renders only when the content actually overflows — a dead scrollbar over
 * a grid that already fits is worse than no scrollbar.
 */
function MatrixScroll({ children }: { children: ReactNode }) {
  const topRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrollWidth, setScrollWidth] = useState(0); // 0 = fits, no top bar

  // No dep array: the grid's width changes with the filters, not with anything
  // this component can name. Re-measuring to the same number is a no-op state
  // set, so this settles in one pass rather than looping.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => setScrollWidth(body.scrollWidth > body.clientWidth ? body.scrollWidth : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    // The box can keep its size while the table inside it grows or shrinks.
    if (body.firstElementChild) ro.observe(body.firstElementChild);
    return () => ro.disconnect();
  });

  // The guard is what stops the pair ping-ponging: assigning scrollLeft fires
  // a scroll event on the target, which syncs straight back.
  const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };

  return (
    <>
      {scrollWidth > 0 && (
        // Purely a duplicate control surface: the grid below is the content.
        <div className="matrix-scroll-top" ref={topRef} aria-hidden="true" onScroll={() => sync(topRef.current, bodyRef.current)}>
          <div style={{ width: scrollWidth }} />
        </div>
      )}
      <div className="matrix-wrap" ref={bodyRef} onScroll={() => sync(bodyRef.current, topRef.current)}>
        {children}
      </div>
    </>
  );
}

// ---------------- Matchups ----------------

const MATCHUP_METRIC_LABELS = {
  winRate: "Win rate",
  avgKoPct: "Avg KO %",
  avgDeathPct: "Avg death %",
  difference: "Avg KO% - Avg Death%",
} as const;
type MatchupMetric = keyof typeof MATCHUP_METRIC_LABELS;
type StockMetric = Exclude<MatchupMetric, "winRate">;

const stockPercent = (value: number | null) => value === null ? "—" : `${num(value, 1)}%`;
const signedNumber = (value: number, digits: number) => `${value > 0 ? "+" : ""}${num(value, digits)}`;
const STOCK_PERCENT_METHOD = "Average damage percent at move-attributed stock losses. Unattributed stock losses are excluded.";

function stockSampleSize({ kos, deaths }: MatchupCell["stockTiming"], metric: StockMetric) {
  if (metric === "avgKoPct") return kos;
  if (metric === "avgDeathPct") return deaths;
  return Math.min(kos, deaths);
}

function stockColorScale(cells: Iterable<MatchupCell>, metric: StockMetric, minStocks: number) {
  let low = Infinity;
  let high = -Infinity;
  for (const { stockTiming } of cells) {
    const value = stockTiming[metric];
    if (value === null || stockSampleSize(stockTiming, metric) < minStocks) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!Number.isFinite(low)) return null;
  if (metric === "difference") {
    const bound = Math.max(5, Math.ceil(Math.max(-low, high) / 5) * 5);
    return { min: -bound, max: bound };
  }
  const min = Math.floor(low / 5) * 5;
  return { min, max: Math.max(min + 5, Math.ceil(high / 5) * 5) };
}

function stockHeatColor(fraction: number, metric: StockMetric) {
  const t = Math.max(0, Math.min(1, fraction));
  if (metric === "difference") {
    const color = t > 0.5 ? "var(--loss)" : "#6db3f2";
    return `color-mix(in srgb, #c4c4c4, ${color} ${Math.abs(t - 0.5) * 200}%)`;
  }
  return `color-mix(in srgb, #e4dbf9, #9b82e8 ${t * 100}%)`;
}

function StockMatrixLegend({ metric, scale }: { metric: StockMetric; scale: ReturnType<typeof stockColorScale> }) {
  const label = (value: number) => metric === "difference" ? `${signedNumber(value, 0)} pp` : `${value}%`;
  const ramp = (start: number, end: number) => <span className="stock-color-ramp" aria-hidden="true"
    style={{ background: `linear-gradient(90deg, ${stockHeatColor(start, metric)}, ${stockHeatColor(end, metric)})` }} />;
  return <div className="matrix-legend stock-matrix-legend">
    {scale && <>
      <span>{label(scale.min)}</span>
      {metric === "difference" ? <>{ramp(0, 0.5)}<span>0 pp</span>{ramp(0.5, 1)}</> : ramp(0, 1)}
      <span>{label(scale.max)}</span>
    </>}
    <span className="sep">Small samples are unshaded</span>
  </div>;
}

export function Matchups({ games, onSelect }: { games: ResolvedGame[]; onSelect: (my: number, opp: number) => void }) {
  const [minGames, setMinGames] = useState(10);
  const [minStocks, setMinStocks] = useState(10);
  const [metric, setMetric] = useState<MatchupMetric>("winRate");
  const { myChars, oppChars, cells } = useMemo(() => matchupMatrix(games), [games]);
  const oppRows = useMemo(() => byOppCharacter(games), [games]);
  const stockScale = useMemo(
    () => metric === "winRate" ? null : stockColorScale(cells.values(), metric, minStocks),
    [cells, metric, minStocks],
  );

  if (games.length === 0) return <div className="empty-note">No games match the current filters.</div>;
  const isWinRate = metric === "winRate";
  const metricLabel = MATCHUP_METRIC_LABELS[metric];

  return (
    <>
      <div className="panel">
        <div className="panel-heading-row">
          <h2 className="panel-title">Matchup matrix — your character × opponent character</h2>
          <div className="panel-controls">
            <label>Cell metric<select value={metric} onChange={event => setMetric(event.target.value as MatchupMetric)}>
              {(Object.keys(MATCHUP_METRIC_LABELS) as MatchupMetric[]).map(key => <option key={key} value={key}>{MATCHUP_METRIC_LABELS[key]}</option>)}
            </select></label>
            <label>{isWinRate ? "Fade cells under (games)" : "Small sample under (stocks)"}
              <select value={isWinRate ? minGames : minStocks} onChange={event => (isWinRate ? setMinGames : setMinStocks)(Number(event.target.value))}>
                {[1, 5, 10, 20, 50].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
        </div>
        <MatrixScroll>
          <table className="matrix">
            <thead>
              <tr>
                <th />
                {oppChars.map((c) => (
                  <th scope="col" key={c}>{charName(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {myChars.map((mc) => (
                <tr key={mc}>
                  <th scope="row">{charName(mc)}</th>
                  {oppChars.map((oc) => {
                    const cell = cells.get(`${mc}:${oc}`);
                    const value = cell ? metric === "winRate" ? cell.winRate : cell.stockTiming[metric] : null;
                    if (!cell || value === null) {
                      return (
                        <td key={oc} className="cell empty">
                          —
                        </td>
                      );
                    }
                    if (metric !== "winRate") {
                      const { kos, deaths } = cell.stockTiming;
                      const size = stockSampleSize(cell.stockTiming, metric);
                      const count = metric === "difference" ? `${countNoun(kos, "KO")} · ${countNoun(deaths, "death")}`
                        : countNoun(size, metric === "avgKoPct" ? "KO" : "death");
                      const display = metric === "difference" ? `${signedNumber(value, 1)} pp` : stockPercent(value);
                      const spoken = metric === "difference" ? `${signedNumber(value, 1)} percentage points` : display;
                      const small = size < minStocks;
                      const color = !small && stockScale
                        ? stockHeatColor((value - stockScale.min) / (stockScale.max - stockScale.min), metric)
                        : undefined;
                      return <td key={oc} className="matchup-stock-cell">
                        <button type="button" className={`matchup-stock-button${color ? " shaded" : ""}${small ? " small-sample" : ""}`}
                          style={color ? { background: color } : undefined}
                          aria-label={`${charName(mc)} versus ${charName(oc)}, ${metricLabel} ${spoken}, ${count}${small ? ", small sample" : ""}. Filter to this matchup.`}
                          onClick={() => onSelect(mc, oc)}>
                          {display}<span className="n">{count}</span>
                          {small && <span className="n">Small sample</span>}
                        </button>
                      </td>;
                    }
                    const alpha = cell.games >= minGames ? 1 : 0.35;
                    return (
                      <td
                        key={oc}
                        className="cell"
                        role="button"
                        tabIndex={0}
                        aria-label={`${charName(mc)} versus ${charName(oc)}, ${pct(cell.winRate, 0)} win rate across ${cell.games} games`}
                        style={{ background: winRateColor(cell.winRate, alpha) }}
                        onClick={() => onSelect(mc, oc)}
                        onKeyDown={(e) => activateOnKey(e, () => onSelect(mc, oc))}
                        title={`${charName(mc)} vs ${charName(oc)}: ${cell.wins}–${cell.losses}`}
                      >
                        {pct(cell.winRate, 0)}
                        <span className="n">n={cell.games}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </MatrixScroll>
        {metric === "winRate" ? <MatrixLegend /> : <StockMatrixLegend metric={metric} scale={stockScale} />}
        <div className="hint">Select a cell to filter the dashboard to that matchup. {isWinRate ? "Faded cells are below the sample threshold." : `Uses your full filtered history. ${STOCK_PERCENT_METHOD}`}
          {metric === "difference" && " Positive values are red: you lose stocks at lower percentages than you take them. pp means percentage points."}
        </div>
      </div>

      <div className="panel">
        <h2>Vs opponent character</h2>
        <table>
          <thead>
            <tr>
              <th>Opponent plays</th>
              <th className="data">Games</th>
              <th className="data">W–L</th>
              <th className="data">Win rate</th>
              {/* "My" is load-bearing: the row is keyed by the opponent's character,
                  so an unqualified "L-cancel" reads as theirs. This is mine. */}
              <th className="data">My L-cancel</th>
            </tr>
          </thead>
          <tbody>
            {oppRows.map((r) => (
              <tr key={r.characterId}>
                <td>{charName(r.characterId)}</td>
                <td className="data">{r.games.toLocaleString()}</td>
                <td className="data">
                  <span className="up">{r.wins}</span>–<span className="down">{r.losses}</span>
                </td>
                <td className="data" style={{ color: winRateColor(r.winRate) }}>{pct(r.winRate)}</td>
                <td
                  className="data"
                  style={r.lCancelAttempts < 100 ? { opacity: 0.55 } : undefined}
                  title={r.lCancelAttempts ? `${r.lCancelAttempts.toLocaleString()} attempts` : undefined}
                >
                  {pct(r.lCancelPct)}
                  {r.lCancelAttempts > 0 && <span className="sample-note">{r.lCancelAttempts.toLocaleString()} att.</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hint">
          My L-cancel is your own rate in games against that character — whether a matchup's pressure costs you tech
          skill — not the opponent's. Whole history in the current filter, no recency window. Hover for attempt counts;
          rows under 100 attempts are faded.
        </div>
      </div>
    </>
  );
}

/** Color-scale key for the win-rate matrices: blue low → neutral → red high. */
function MatrixLegend() {
  return (
    <div className="matrix-legend">
      <span>0%</span>
      <span className="ramp" aria-hidden="true" />
      <span>50%</span>
      <span className="ramp ramp-hi" aria-hidden="true" />
      <span>100% win rate</span>
      <span className="sep">·</span>
      <span>faded = small sample</span>
    </div>
  );
}

// ---------------- Stages ----------------

/** Stage × character win-rate grid shared by the two counterpick panels. */
function StageCharGrid({
  games,
  side,
  minGames,
  onSelect,
}: {
  games: ResolvedGame[];
  side: "opp" | "mine";
  minGames: number;
  onSelect: (stageId: number, charId: number, side: "opp" | "mine") => void;
}) {
  const { stages, chars, cells } = useMemo(() => stageCharMatrix(games, side), [games, side]);
  if (stages.length === 0) return <div className="empty-note">No games match the current filters.</div>;
  return (
    <MatrixScroll>
      <table className="matrix">
        <thead>
          <tr>
            <th />
            {chars.map((c) => (
              <th key={c}>{charName(c)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s}>
              <th>{stageName(s)}</th>
              {chars.map((c) => {
                const cell = cells.get(`${s}:${c}`);
                if (!cell || cell.decided === 0) {
                  return (
                    <td key={c} className="cell empty">
                      ·
                    </td>
                  );
                }
                const alpha = cell.games >= minGames ? 1 : 0.35;
                return (
                  <td
                    key={c}
                    className="cell"
                    role="button"
                    tabIndex={0}
                    aria-label={`${stageName(s)}, ${side === "opp" ? "versus" : "as"} ${charName(c)}, ${pct(cell.winRate, 0)} win rate across ${cell.games} games`}
                    style={{ background: winRateColor(cell.winRate, alpha) }}
                    onClick={() => onSelect(s, c, side)}
                    onKeyDown={(e) => activateOnKey(e, () => onSelect(s, c, side))}
                    title={`${stageName(s)} ${side === "opp" ? "vs" : "as"} ${charName(c)}: ${cell.wins}–${cell.losses}`}
                  >
                    {pct(cell.winRate, 0)}
                    <span className="n">n={cell.games}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <MatrixLegend />
    </MatrixScroll>
  );
}

type StageSortKey = "games" | "wins" | "winRate";

export function Stages({
  games,
  onSelect,
}: {
  games: ResolvedGame[];
  onSelect: (stageId: number, charId: number, side: "opp" | "mine") => void;
}) {
  const [minGames, setMinGames] = useState(10);
  const [sort, setSort] = useState<{ key: StageSortKey; direction: "asc" | "desc" }>({ key: "games", direction: "desc" });
  const rows = useMemo(() => byStage(games), [games]);
  const sortedRows = useMemo(() => [...rows].sort((a, b) => {
    const aValue = a[sort.key];
    const bValue = b[sort.key];
    const tieBreak = b.games - a.games || a.stageId - b.stageId;
    if (aValue === null) return bValue === null ? tieBreak : 1;
    if (bValue === null) return -1;
    return (sort.direction === "asc" ? aValue - bValue : bValue - aValue) || tieBreak;
  }), [rows, sort]);
  if (rows.length === 0) return <div className="empty-note">No games match the current filters.</div>;
  const max = Math.max(...rows.map((r) => r.games));
  const sortableHeader = (key: StageSortKey, label: string) => {
    const active = sort.key === key;
    const nextDirection = active && sort.direction === "desc" ? "asc" : "desc";
    const action = `Sort by ${key === "wins" ? "wins" : label.toLowerCase()}, ${nextDirection === "asc" ? "lowest" : "highest"} first`;
    return (
      <th className={`metric-sortable data${active ? " active" : ""}`} aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          title={action}
          aria-label={action}
          onClick={() => setSort((previous) => ({ key, direction: previous.key === key && previous.direction === "desc" ? "asc" : "desc" }))}
        >
          {label}<span aria-hidden="true">{active ? (sort.direction === "asc" ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    );
  };
  return (
    <>
    <div className="panel">
      <h2>By stage</h2>
      <table>
        <thead>
          <tr>
            <th>Stage</th>
            {sortableHeader("games", "Games")}
            {sortableHeader("wins", "W–L")}
            {sortableHeader("winRate", "Win rate")}
            <th style={{ width: "38%" }} />
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((r) => (
            <tr key={r.stageId}>
              <td>{stageName(r.stageId)}</td>
              <td className="data">{r.games.toLocaleString()}</td>
              <td className="data">
                <span className="up">{r.wins}</span>–<span className="down">{r.losses}</span>
              </td>
              <td className="data" style={{ color: winRateColor(r.winRate) }}>{pct(r.winRate)}</td>
              <td>
                <div style={{ background: "var(--bg-raised)", borderRadius: 4, height: 8 }}>
                  <div
                    style={{
                      width: `${((r.games / max) * 100).toFixed(1)}%`,
                      background: winRateColor(r.winRate, 0.9),
                      height: 8,
                      borderRadius: 4,
                    }}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    <div className="panel">
      <h2>Counterpick helper — stage × opponent character</h2>
      <div style={{ marginBottom: 10 }}>
        <label style={{ fontSize: 12, color: "var(--muted)" }}>
          Fade cells under{" "}
          <select value={minGames} onChange={(e) => setMinGames(Number(e.target.value))}>
            {[1, 5, 10, 20, 50].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>{" "}
          games
        </label>
      </div>
      <StageCharGrid games={games} side="opp" minGames={minGames} onSelect={onSelect} />
      <div className="hint">
        Where you actually win each matchup — green columns are safe picks against that character, red ones are bans.
        Click a cell to scope the dashboard to that stage + opponent character.
      </div>
    </div>

    <div className="panel">
      <h2>My character × stage</h2>
      <StageCharGrid games={games} side="mine" minGames={minGames} onSelect={onSelect} />
      <div className="hint">Same grid keyed on your own character — where each of your characters over- or under-performs.</div>
    </div>
    </>
  );
}

// ---------------- Opponents ----------------

/**
 * Opponents per page. The list is sorted by games played, so page 1 is the
 * people you actually play and the tail is one-off netplay encounters — 100 at
 * once buried the panels underneath without telling anyone anything. Paging
 * keeps the whole history reachable without putting it all on screen.
 */
const OPPONENT_ROWS = 25;

/**
 * Set-level framing: players think in sets, not games — "I went 3–1 in the
 * runback". Sets are always best of three (see computeSets); an unfinished
 * trailing set is not counted.
 */
/** The set summary bars. Split from RecentSets so the game log can sit between them. */
function SetsKpis({ s }: { s: SetsSummary }) {
  if (s.sets === 0) return null;
  return (
    <div className="kpi-strip">
      <Kpi label="Sets" value={int(s.sets)} />
      <Kpi label="Set record" value={`${s.wins}–${s.losses}`} />
      <Kpi label="Set win rate" value={pct(s.setWinRate)} />
      <Kpi label="Games / set" value={num(s.avgGames, 1)} />
      <Kpi
        label="After dropping game 1"
        value={s.afterG1Loss.total ? pct(s.afterG1Loss.wins / s.afterG1Loss.total, 0) : "—"}
        delta={s.afterG1Loss.total ? `${s.afterG1Loss.wins} of ${s.afterG1Loss.total} sets won` : undefined}
      />
      <Kpi
        label="Sets that went to game 3"
        value={s.deciders.total ? pct(s.deciders.wins / s.deciders.total, 0) : "—"}
        delta={s.deciders.total ? `${s.deciders.wins} of ${s.deciders.total} won` : undefined}
      />
    </div>
  );
}

/**
 * Recent sets, collapsed by default like the session log: the bars above are
 * the summary worth landing on, this table is for going looking.
 *
 * Separate from SetsKpis so Opponents can order the game log between the two —
 * and so a library with no completed sets, which renders neither of these,
 * still gets its game log.
 */
function RecentSets({
  sets,
  s,
  onSelect,
}: {
  sets: GameSet[];
  s: SetsSummary;
  onSelect: (code: string) => void;
}) {
  const [logOpen, setLogOpen] = useState(false);
  if (s.sets === 0) return null;
  const recent = [...sets].reverse().slice(0, 15);
  return (
    <div className="panel">
      <h2 className="panel-disclosure">
        <button aria-expanded={logOpen} aria-controls="recent-sets" onClick={() => setLogOpen((v) => !v)}>
          Recent sets
          <span className="panel-disclosure-meta">
            latest {Math.min(recent.length, s.sets).toLocaleString()} of {s.sets.toLocaleString()}
            <span aria-hidden="true">{logOpen ? "▲" : "▼"}</span>
          </span>
        </button>
      </h2>
      {logOpen && (
      <div id="recent-sets">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Opponent</th>
            <th className="data">Score</th>
            <th className="data">Result</th>
            <th className="data">Games</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((set, i) => (
            <tr key={`${set.oppCode}-${set.start?.getTime() ?? i}`} className="clickable" role="button" tabIndex={0} aria-label={`Filter to opponent ${set.oppCode}`} onClick={() => onSelect(set.oppCode)} onKeyDown={(e) => activateOnKey(e, () => onSelect(set.oppCode))}>
              <td className="data">{shortDate(set.start)}</td>
              <td style={{ fontFamily: "var(--font-data)" }}>
                {set.oppCode}
                {set.oppName && <span style={{ color: "var(--faint)" }}> · {set.oppName}</span>}
              </td>
              <td className="data">
                <span className="up">{set.wins}</span>–<span className="down">{set.losses}</span>
              </td>
              <td className="data">
                <span className={`wl-pill ${set.result === "W" ? "up" : "down"}`}>{set.result}</span>
              </td>
              <td className="data">{set.games.length}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint">
        A set is consecutive games against the same opponent, best of three — it ends when someone reaches two wins,
        and the next game starts a new one. A 20-minute gap also ends it, and a trailing set nobody won is not
        counted. Click a row to filter to that opponent.
      </div>
      </div>
      )}
    </div>
  );
}

export function Opponents({
  games,
  accounts,
  onSelect,
}: {
  games: ResolvedGame[];
  accounts: Account[];
  onSelect: (code: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const rows = useMemo(() => byOpponent(games), [games]);
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return rows.filter(
      (r) => !q || r.code.toLowerCase().includes(q) || (r.displayName ?? "").toLowerCase().includes(q),
    );
  }, [rows, query]);
  // Computed here rather than inside the sets components so both read the same
  // pass, and so Opponents controls where the game log lands between them.
  const sets = useMemo(() => computeSets(games), [games]);
  const setsSum = useMemo(() => setsSummary(sets), [sets]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / OPPONENT_ROWS));
  // Clamped rather than reset in an effect: a dashboard filter can shrink the
  // list under whatever page you were on, and deriving the page keeps that from
  // rendering an empty table for a frame.
  const current = Math.min(page, pageCount - 1);
  const start = current * OPPONENT_ROWS;
  const visible = filtered.slice(start, start + OPPONENT_ROWS);
  if (rows.length === 0) return <div className="empty-note">No opponents with connect codes in the current filter.</div>;
  return (
    <>
    {/* Bars first, then the two collapsed logs: the tab opens on the summary
        and the opponents table rather than on two long tables. */}
    <SetsKpis s={setsSum} />
    <GameLog games={games} accounts={accounts} />
    <RecentSets sets={sets} s={setsSum} onSelect={onSelect} />
    <div className="panel">
      <h2>Opponents</h2>
      <div style={{ marginBottom: 10 }}>
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0); // a new search should start at its own first page
          }}
          placeholder="Search code or name…"
          style={{
            background: "var(--panel-2)",
            border: "1px solid var(--line)",
            borderRadius: 8,
            color: "var(--text)",
            padding: "7px 10px",
            fontFamily: "var(--font-data)",
            fontSize: 12,
            width: 240,
          }}
        />
      </div>
      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Plays</th>
            <th className="data">Games</th>
            <th className="data">W–L</th>
            <th className="data">Win rate</th>
            <th className="data">Last played</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.code} className="clickable" role="button" tabIndex={0} aria-label={`Filter to opponent ${r.code}`} onClick={() => onSelect(r.code)} onKeyDown={(e) => activateOnKey(e, () => onSelect(r.code))}>
              <td style={{ fontFamily: "var(--font-data)" }}>{r.code}</td>
              <td>{r.displayName ?? "—"}</td>
              <td>{charName(r.topCharacter)}</td>
              <td className="data">{r.games.toLocaleString()}</td>
              <td className="data">
                <span className="up">{r.wins}</span>–<span className="down">{r.losses}</span>
              </td>
              <td className="data" style={{ color: winRateColor(r.winRate) }}>{pct(r.winRate)}</td>
              <td className="data">{shortDate(r.lastPlayed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {filtered.length === 0 && <div className="empty-note">No opponent matches that search.</div>}
      {pageCount > 1 && (
        <div className="pager">
          <button className="ghost" disabled={current === 0} onClick={() => setPage(current - 1)}>
            ← Prev
          </button>
          <span className="pager-count">
            {(start + 1).toLocaleString()}–{(start + visible.length).toLocaleString()} of{" "}
            {filtered.length.toLocaleString()} · page {current + 1} of {pageCount}
          </span>
          <button className="ghost" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>
            Next →
          </button>
        </div>
      )}
      <div className="hint">
        Click a row to filter the dashboard to that opponent. Sorted by games played, so later pages are the
        one-off encounters.
      </div>
    </div>
    </>
  );
}

// ---------------- Execution ----------------

type BenchmarkKind = "diamond" | "master" | "community" | "tournament" | "pro";

const EXECUTION_BENCHMARK_STYLES: { key: BenchmarkKind; label: string; color: string; dash: string }[] = [
  { key: "diamond", label: BENCHMARK_LABELS.diamond, color: "#7cc8f8", dash: "5 3" },
  { key: "master", label: BENCHMARK_LABELS.master, color: "#c6a0f6", dash: "10 4" },
  { key: "community", label: BENCHMARK_LABELS.community, color: "#4fc9c4", dash: "2 5" },
  { key: "tournament", label: BENCHMARK_LABELS.tournament, color: "#e8b54d", dash: "2 3" },
  { key: "pro", label: BENCHMARK_LABELS.pro, color: "#e87fd0", dash: "8 3 2 3" },
];

interface ExecutionBenchmarks {
  comparisonSource?: ComparisonSource;
  rankedState?: Pick<RankedBenchmarkState, "manifest" | "loading" | "error">;
  characterId: number | null;
  opponentCharacterId: number | null;
  stageId: number | null;
  communityBenchmark: CommunityBenchmarkRow | null;
  communityExecution: CommunityExecutionRow | null;
  communityMoves: CommunityMoveRow[];
  tournament: ArchiveRollup | null;
  pro: ArchiveRollup | null;
  diamond: BenchmarkMetricRow | null;
  master: BenchmarkMetricRow | null;
  rankedMoves?: Record<(typeof RANKED_TIERS)[number], BenchmarkMetricRow | null>;
}

const emptyExecutionBenchmarks = (characterId: number | null, opponentCharacterId: number | null): ExecutionBenchmarks => ({
  characterId,
  opponentCharacterId,
  stageId: null,
  communityBenchmark: null,
  communityExecution: null,
  communityMoves: [],
  tournament: null,
  pro: null,
  diamond: null,
  master: null,
});

function useExecutionBenchmarks(
  hasGames: boolean,
  demoGames: ResolvedGame[] | undefined,
  selectedCharacterId: number | null,
  selectedOpponentCharacterId: number | null,
  selectedStageId: number | null,
): ExecutionBenchmarks {
  const ranked = useRankedBenchmarks({ characterId: selectedCharacterId, opponentCharacterId: selectedOpponentCharacterId, stageId: selectedStageId });
  const [benchmarks, setBenchmarks] = useState<ExecutionBenchmarks>(() =>
    emptyExecutionBenchmarks(selectedCharacterId, selectedOpponentCharacterId));

  useEffect(() => {
    const base = emptyExecutionBenchmarks(selectedCharacterId, selectedOpponentCharacterId);
    setBenchmarks(base);
    if (!hasGames) return;
    let alive = true;
    // Each source can publish independently: an archive outage must not hide
    // healthy community rows, nor a failed pro query hide the Tournament sample.
    void (demoGames ? Promise.resolve(demoCommunitySnapshot(demoGames)) : fetchCommunitySnapshot())
      .then((community) => {
        if (!alive) return;
        const communityCharacterId = selectedCharacterId ?? -1;
        setBenchmarks((previous) => ({
          ...previous,
          communityBenchmark: community?.benchmarks.find((row) => row.characterId === communityCharacterId) ?? null,
          communityExecution: community?.execution.find((row) =>
            row.lookbackDays === null && row.characterId === communityCharacterId) ?? null,
          communityMoves: community?.moves.filter((row) =>
            row.lookbackDays === null && (selectedCharacterId === null || row.characterId === selectedCharacterId)) ?? [],
        }));
      })
      .catch(() => { /* Archive comparisons remain usable without community data. */ });
    void fetchLatestArchiveDataset()
      .then((dataset) => {
        if (!alive || !dataset) return;
        void fetchArchiveCommunityBenchmarks(dataset.id, selectedCharacterId, "singles", selectedOpponentCharacterId)
          .then((archive) => {
            if (!alive) return;
            setBenchmarks((previous) => ({ ...previous, tournament: archive.broad }));
          })
          .catch(() => { /* Other sources remain visible without field archive data. */ });
        void fetchArchiveProAggregateAtlasRows(dataset.id, selectedCharacterId, "singles", selectedOpponentCharacterId)
          .then((proRows) => {
            if (!alive) return;
            setBenchmarks((previous) => ({
              ...previous,
              pro: proRows.find((row) => row.opponent_character_id === selectedOpponentCharacterId && row.stage_id === null) ?? null,
            }));
          })
          .catch(() => { /* Other sources remain visible without pro archive data. */ });
      })
      .catch(() => { /* Charts remain fully usable without remote benchmarks. */ });
    return () => { alive = false; };
  }, [hasGames, demoGames, selectedCharacterId, selectedOpponentCharacterId]);

  // Never render a previous matchup under newly selected filters while its request starts.
  const archive = benchmarks.characterId === selectedCharacterId && benchmarks.opponentCharacterId === selectedOpponentCharacterId
    ? benchmarks : emptyExecutionBenchmarks(selectedCharacterId, selectedOpponentCharacterId);
  return {
    ...archive, rankedState: ranked, stageId: selectedStageId,
    diamond: rankedMetricRow(ranked.diamond), master: rankedMetricRow(ranked.master),
    rankedMoves: { diamond: rankedMetricRow(ranked.diamond, "move"), master: rankedMetricRow(ranked.master, "move") },
  };
}

function archiveBenchmarkLabel(benchmarks: ExecutionBenchmarks): string {
  const offense = benchmarks.characterId === null ? "Offense by all characters" : `${charName(benchmarks.characterId)} offense`;
  const opponent = benchmarks.opponentCharacterId === null ? "all defending characters" : charName(benchmarks.opponentCharacterId);
  return `${offense} against ${opponent}`;
}

function ReferenceScope({ benchmarks, includeCommunity = true }: { benchmarks: ExecutionBenchmarks; includeCommunity?: boolean }) {
  const stage = benchmarks.stageId === null ? "all stages" : `${stageName(benchmarks.stageId)} for Diamond and Master, all stages for Tournament and Pro`;
  const communityScope = benchmarks.characterId === null ? "offense by all characters" : `${charName(benchmarks.characterId)} offense`;
  return <p className="hint reference-scope">
    <strong>Historical references</strong> · {archiveBenchmarkLabel(benchmarks)} · {stage} · all available dates.
    {includeCommunity && <> SSBMStats Community covers {communityScope} against all defending characters, all stages.</>}
  </p>;
}

interface ExecutionChartLine {
  key: string;
  label: string;
  color: string;
  kind: "mine" | "opponent" | "reference";
  dash?: string;
  connectNulls?: boolean;
}

function useChartEmphasis(lines: ExecutionChartLine[]) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const candidate = hovered ?? focused;
  return { active: lines.some(line => line.key === candidate) ? candidate : null, setHovered, setFocused };
}

function chartLineAppearance(line: ExecutionChartLine, active: string | null) {
  const emphasized = active === line.key;
  return {
    strokeWidth: emphasized ? 3.5 : line.kind === "mine" ? 3 : line.kind === "opponent" ? 1.75 : 1.25,
    strokeOpacity: active ? (emphasized ? 1 : 0.2) : line.kind === "mine" ? 1 : line.kind === "opponent" ? 0.8 : 0.6,
  };
}

function renderChartLines(lines: ExecutionChartLine[], active: string | null) {
  // Explicit layers keep local trends above references that load asynchronously.
  return lines.map(line => <Line
    key={line.key}
    type={line.kind === "reference" ? "linear" : "monotone"}
    dataKey={line.key}
    name={line.label}
    stroke={line.color}
    zIndex={line.kind === "mine" ? 420 : line.kind === "opponent" ? 410 : 400}
    {...chartLineAppearance(line, active)}
    strokeDasharray={line.dash}
    dot={false}
    activeDot={line.kind === "reference" ? false : undefined}
    isAnimationActive={line.kind === "reference" ? false : undefined}
    connectNulls={line.connectNulls}
  />);
}

function ExecutionChartLegend({ lines, emphasis }: {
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

function BenchmarkAvailability({ benchmarks, available, context = "this metric and filter" }: {
  benchmarks: ExecutionBenchmarks;
  available: (source: BenchmarkKind) => boolean;
  context?: string;
}) {
  const missing = EXECUTION_BENCHMARK_STYLES.filter(style => !available(style.key)
    && !(benchmarks.rankedState?.loading && (style.key === "diamond" || style.key === "master")));
  return missing.length > 0 ? <div className="hint execution-reference-unavailable" role="status">
    No matching reference for {context}: {missing.map(style => style.label).join(", ")}.
  </div> : null;
}

function ChartReferenceScope({ benchmarks }: { benchmarks: ExecutionBenchmarks }) {
  const scope = archiveBenchmarkLabel(benchmarks);
  const rankedSource = benchmarks.rankedState?.manifest?.source.url
    ?? "https://huggingface.co/datasets/erickfm/melee-ranked-replays/tree/ef54ddc230e01373ff2a179b49a7e559af788081";
  return <ul className="execution-reference-scope">
    <li><strong>Diamond / Master Slippi:</strong> {scope}; {benchmarks.stageId === null ? "all stages" : stageName(benchmarks.stageId)}.
      {" "}<span className="execution-reference-credit">Source: <a href={rankedSource} target="_blank" rel="noreferrer">Slippi ranked data from Fizzi</a>.</span></li>
    <li><strong>Tournament:</strong> Venue + tournament games, counted once; {scope}; all stages.
      {" "}<span className="execution-reference-credit">Source: <a href="https://replays.nikki.sh/" target="_blank" rel="noreferrer">Slippi tournament replays from Nikki</a>.</span></li>
    <li><strong>Pro Tournament:</strong> Identified pros in conservative tournament games; same filters as Tournament.
      {" "}<span className="execution-reference-credit">Source: <a href="https://replays.nikki.sh/" target="_blank" rel="noreferrer">Slippi tournament replays from Nikki</a>.</span></li>
    <li><strong>SSBMStats Community:</strong> {benchmarks.characterId === null ? "All characters" : charName(benchmarks.characterId)}; all opponents and stages; player-balanced headline medians.
      {" "}<span className="execution-reference-credit">Source: <a href="/?view=community">SSBMStats community contributions</a>.</span></li>
  </ul>;
}

function BenchmarkFootnote() {
  return <ul className="execution-chart-method">
    <li><strong>Local filters:</strong> Date, mode, account, and opponent code apply to your replays. References use their full available dates and their own source criteria.</li>
    <li><strong>Reference lines:</strong> Fixed benchmarks.</li>
    <li><strong>Missing data:</strong> No qualifying published sample; no broader fallback.</li>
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

function archiveExecutionBenchmark(row: BenchmarkMetricRow | null, metric: ExecMetricKey): number | null {
  if (!row) return null;
  const values = row.metrics;
  if (metric === "lCancel") {
    const attempts = values.lCancelSuccess + values.lCancelFail;
    return attempts > 0 ? 100 * values.lCancelSuccess / attempts : null;
  }
  if (metric === "groundTechSuccess") {
    const successes = values.techInPlace + values.techToward + values.techAway;
    const attempts = successes + values.techMissed;
    return attempts > 0 ? 100 * successes / attempts : null;
  }
  if (metric === "wallTechSuccess") {
    const attempts = values.wallTechSuccess + values.wallTechMissed;
    return attempts > 0 ? 100 * values.wallTechSuccess / attempts : null;
  }
  if (metric === "opk") return values.openingsPerKillSamples > 0 ? values.openingsPerKillSum / values.openingsPerKillSamples : null;
  if (metric === "dpo") return values.damagePerOpeningSamples > 0 ? values.damagePerOpeningSum / values.damagePerOpeningSamples : null;
  return values.inputsPerMinuteSamples > 0 ? values.inputsPerMinuteSum / values.inputsPerMinuteSamples : null;
}

function archiveGroundTechBreakdown(row: BenchmarkMetricRow | null): [number | null, number | null, number | null] {
  if (!row) return [null, null, null];
  const { techInPlace, techToward, techAway } = row.metrics;
  const successful = techInPlace + techToward + techAway;
  return successful > 0
    ? [techInPlace / successful, techToward / successful, techAway / successful]
    : [null, null, null];
}

function executionBenchmarkValue(benchmarks: ExecutionBenchmarks, kind: BenchmarkKind, metric: ExecMetricKey): number | null {
  if (kind !== "community") {
    return archiveExecutionBenchmark(benchmarks[kind], metric);
  }
  if (metric === "lCancel") return benchmarks.communityBenchmark?.lCancel?.p50 ?? benchmarks.communityExecution?.lCancelSuccess ?? null;
  if (metric === "groundTechSuccess") return benchmarks.communityExecution?.groundTechSuccess ?? null;
  if (metric === "wallTechSuccess") return null;
  if (metric === "opk") return benchmarks.communityBenchmark?.openingsPerKill?.p50 ?? null;
  if (metric === "dpo") return benchmarks.communityBenchmark?.damagePerOpening?.p50 ?? null;
  return benchmarks.communityBenchmark?.inputsPerMinute?.p50 ?? null;
}

/** Rolling ROLLING_WINDOW-game average of a single execution metric, chosen via chips. */
function RollingExecChart({ games, benchmarks }: { games: ResolvedGame[]; benchmarks: ExecutionBenchmarks }) {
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

interface SeriesDef {
  key: string;
  label: string;
  color: string;
  value: (g: ResolvedGame) => number | null;
  /** Opponent counterpart; when present the chart offers a "vs opponents" toggle that overlays dashed lines. */
  oppValue?: (g: ResolvedGame) => number | null;
}

// No reds here: red stays reserved for loss/danger, not series identity.
const ACTION_COLORS: Record<keyof ActionCounts, string> = {
  rolls: "#4fc9c4",
  airDodges: "#e8b54d",
  spotDodges: "#e87fd0",
  wavedashes: "#8f7ff7",
  wavelands: "#6db3f2",
  dashDances: "#3fcf8e",
  ledgeGrabs: "#9adb4f",
  crouchCancels: "#f0dc64",
  grabs: "#f2985e",
};

const ACTION_SERIES: SeriesDef[] = [
  ...ACTION_LABELS.map<SeriesDef>(({ key, label }) => ({
    key,
    label,
    color: ACTION_COLORS[key],
    value: (g) => g.me.actions?.[key] ?? 0,
    oppValue: (g) => g.opp.actions?.[key] ?? 0,
  })),
  {
    key: "ledgedashes",
    label: "Ledgedashes",
    color: "#b8a0ff",
    value: (g) => ledgedashCount(g),
    oppValue: (g) => ledgedashCount(g, g.opp),
  },
  {
    key: "techInPlace",
    label: "Tech in place",
    color: "#c4e86b",
    value: (g) => g.me.techs?.inPlace ?? 0,
    oppValue: (g) => g.opp.techs?.inPlace ?? 0,
  },
  {
    key: "techIn",
    label: "Tech in",
    color: "#72d6a4",
    value: (g) => g.me.techs?.toward ?? 0,
    oppValue: (g) => g.opp.techs?.toward ?? 0,
  },
  {
    key: "techAway",
    label: "Tech away",
    color: "#f2c45e",
    value: (g) => g.me.techs?.away ?? 0,
    oppValue: (g) => g.opp.techs?.away ?? 0,
  },
];

function communityActionBenchmark(row: CommunityExecutionRow | null, key: string): number | null {
  if (!row || row.games <= 0) return null;
  if (key === "techInPlace") return row.techInPlaceCount === null ? null : row.techInPlaceCount / row.games;
  if (key === "techIn") return row.techInCount === null ? null : row.techInCount / row.games;
  if (key === "techAway") return row.techAwayCount === null ? null : row.techAwayCount / row.games;
  if (!(key in ACTION_COLORS) || !row.actionCounts) return null;
  const value = row.actionCounts[key as keyof ActionCounts];
  return value === undefined ? null : value / row.games;
}

function archiveActionBenchmark(row: BenchmarkMetricRow | null, key: string): number | null {
  if (!row || row.game_count <= 0) return null;
  if (key === "techInPlace") return row.metrics.techInPlace / row.game_count;
  if (key === "techIn") return row.metrics.techToward / row.game_count;
  if (key === "techAway") return row.metrics.techAway / row.game_count;
  if (!(key in ACTION_COLORS)) return null;
  const value = row.metrics.actions?.[key as keyof ActionCounts];
  return value === undefined ? null : value / row.game_count;
}

function actionBenchmarkValue(benchmarks: ExecutionBenchmarks, kind: BenchmarkKind, key: string): number | null {
  if (kind === "community") return communityActionBenchmark(benchmarks.communityExecution, key);
  return archiveActionBenchmark(benchmarks[kind], key);
}

function actionRateDifference(
  mine: number | null,
  field: number | null,
  localGames: number,
  fieldGames: number,
): { direction: "above" | "below"; strength: number } | null {
  if (mine === null || field === null || localGames < 10 || fieldGames < 25) return null;
  const gap = mine - field;
  const threshold = Math.max(0.5, Math.abs(field) * 0.35);
  if (Math.abs(gap) < threshold) return null;
  return {
    direction: gap > 0 ? "above" : "below",
    strength: Math.min(1, 0.15 + Math.max(0, Math.abs(gap) / threshold - 1) * 0.425),
  };
}

function actionRateDifferenceStyle(difference: ReturnType<typeof actionRateDifference>): CSSProperties | undefined {
  if (!difference) return undefined;
  return {
    "--diff-bg": String(0.06 + difference.strength * 0.28),
    "--diff-border": String(0.18 + difference.strength * 0.42),
  } as CSSProperties;
}

/** Per-game line chart with one chip-selected action at a time. */
function PerGameMetricChart({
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

const MOVE_METRIC_CHOICES: { key: MoveMetricKey; label: string; unit: string; digits: number }[] = [
  { key: "attemptsPerGame", label: "Attempted / game", unit: "", digits: 1 },
  { key: "noHitPerGame", label: "No-hit uses / game", unit: "", digits: 1 },
  { key: "noHitRate", label: "No-hit rate", unit: "%", digits: 1 },
  { key: "landedPerGame", label: "Landed / game", unit: "", digits: 1 },
  { key: "whiffedPerGame", label: "Whiffed / Game", unit: "", digits: 1 },
  { key: "dmgPerGame", label: "Dmg / game", unit: "", digits: 1 },
  { key: "dmgShare", label: "Dmg share", unit: "%", digits: 1 },
  { key: "avgDmgPerHit", label: "Avg dmg / hit", unit: "", digits: 1 },
  { key: "killsPerGame", label: "Kills / game", unit: "", digits: 2 },
  { key: "killShare", label: "Kill share", unit: "%", digits: 1 },
  { key: "avgKillPct", label: "Avg kill %", unit: "%", digits: 0 },
  { key: "lCancelPct", label: "L-cancel", unit: "%", digits: 1 },
];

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

function archiveBenchmarkSample(row: BenchmarkMetricRow | null, includeProCount = false): string {
  if (!row) return "—";
  const games = countNoun(row.game_count, "player-game");
  return includeProCount && row.identified_player_count !== null ? `${games} · ${countNoun(row.identified_player_count, "pro")}` : games;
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

const kpiPctValue = (value: number | null, digits: number) => value !== null ? `${num(value, digits)}%` : "—";

function TechKpi({ summary }: { summary: ExecutionSummary }) {
  const ground = kpiPctValue(summary.groundTechSuccess, 1);
  const wall = kpiPctValue(summary.wallTechSuccess, 1);
  const inPlace = kpiPctValue(summary.groundTechInPlace, 0);
  const inward = kpiPctValue(summary.groundTechIn, 0);
  const away = kpiPctValue(summary.groundTechAway, 0);
  const split = `${inPlace}/${inward}/${away}`;
  return (
    <div className="kpi tech-kpi">
      <div className="label">Tech success % — last {summary.games}</div>
      <div className="tech-kpi-line primary" title="Ground Tech Success" aria-label={`Ground Tech Success: ${ground}`}>Ground Tech: <span className="tech-kpi-value">{ground}</span></div>
      <div className="tech-kpi-line" title="Wall Tech Success" aria-label={`Wall Tech Success: ${wall}`}>Wall Tech: <span className="tech-kpi-value">{wall}</span></div>
      <div className="tech-kpi-split" title="Ground tech mix: in-place / in / away" aria-label={`Ground tech mix, in-place, in, away: ${split}`}>% of ground total (in-place/in/away): {split}</div>
    </div>
  );
}

export function Execution({
  games,
  isDemo = false,
  demoGames,
  selectedCharacterId,
  selectedOpponentCharacterId,
  selectedStageId = null,
  selectedOpponentCode = null,
  onSelectOpponentCharacter,
  onAnalyzeInteractions,
  onSelectAnalysisFiles,
  analyzingInteractions = false,
}: {
  games: ResolvedGame[];
  isDemo?: boolean;
  demoGames?: ResolvedGame[];
  selectedCharacterId: number | null;
  selectedOpponentCharacterId: number | null;
  selectedStageId?: number | null;
  selectedOpponentCode?: string | null;
  onSelectOpponentCharacter: (id: number | null) => void;
  onAnalyzeInteractions?: () => void;
  onSelectAnalysisFiles?: () => void;
  analyzingInteractions?: boolean;
}) {
  const [moveSide, setMoveSide] = useState<"me" | "opp">("me");
  const [yourMoveMetric, setYourMoveMetric] = useState<MoveMetricKey>("attemptsPerGame");
  const [opponentMoveMetric, setOpponentMoveMetric] = useState<MoveMetricKey>("killShare");
  const [comparisonSource, setComparisonSource] = useState<ComparisonSource>("master");
  const moveHeading = useRef<HTMLHeadingElement>(null);
  const selectOpponent = (id: number | null) => {
    onSelectOpponentCharacter(id);
    moveHeading.current?.focus();
  };
  const demoReferenceGames = isDemo ? demoGames ?? games : undefined;
  // The charts cover the whole filter; everything under them describes current
  // form, so it reads the trailing window the charts smooth over. The same
  // number on purpose — see ROLLING_WINDOW.
  const recentGames = useMemo(() => games.slice(-ROLLING_WINDOW), [games]);
  const summary = useMemo(() => executionSummary(games), [games]);
  const stockTiming = useMemo(() => stockTimingSummary(recentGames), [recentGames]);
  const actions = useMemo(() => actionAverages(recentGames), [recentGames]);
  const neutral = useMemo(() => neutralSummary(recentGames), [recentGames]);
  const loadedBenchmarks = useExecutionBenchmarks(games.length > 0, demoReferenceGames, selectedCharacterId, selectedOpponentCharacterId, selectedStageId);
  const benchmarks = { ...loadedBenchmarks, comparisonSource };
  const interactionPanel = <Interactions games={recentGames} isDemo={isDemo} onAnalyze={onAnalyzeInteractions}
    onSelectReplayFiles={onSelectAnalysisFiles} analyzing={analyzingInteractions}
    benchmarkScope={{ characterId: selectedCharacterId, opponentCharacterId: selectedOpponentCharacterId, stageId: selectedStageId }} />;
  if (games.length === 0) return <>{interactionPanel}<div className="empty-note">No games match the current filters.</div></>;
  return (
    <>
      <div className="kpi-strip compact execution-kpis">
        <Kpi label={`Avg KO % — last ${recentGames.length} games`} value={stockPercent(stockTiming.avgKoPct)} delta={countNoun(stockTiming.kos, "move-attributed KO")} />
        <Kpi label={`Avg death % — last ${recentGames.length} games`} value={stockPercent(stockTiming.avgDeathPct)} delta={countNoun(stockTiming.deaths, "move-attributed death")} />
        <Kpi label={`L-cancel success % — last ${summary.games}`} value={summary.lCancel !== null ? `${num(summary.lCancel, 1)}%` : "—"} />
        <TechKpi summary={summary} />
        <Kpi label={`Openings / kill — last ${summary.games}`} value={num(summary.opk, 2)} />
        <Kpi label={`Damage / opening — last ${summary.games}`} value={num(summary.dpo, 1)} />
        <Kpi label={`Inputs / min — last ${summary.games}`} value={int(summary.ipm)} />
        <div className="kpi">
          <div className="label">Actions / min — last {actions.covered} games</div>
          <dl className="execution-action-readout">
            {actions.rows.filter(row => ["wavedashes", "wavelands", "dashDances", "crouchCancels"].includes(row.key)).map(row => (
              <Fragment key={row.key}><dt>{row.label}</dt><dd>{num(row.perMinute, 1)}</dd></Fragment>
            ))}
          </dl>
        </div>
      </div>
      <p className="hint stock-percent-method">{STOCK_PERCENT_METHOD} Avg KO % is your opponents’ percent when you take a stock. Avg death % is your percent when they take one.</p>

      <div className="execution-reference-controls">
        <div className="execution-chart-guidance"><strong>Your trend is the solid line.</strong><span className="hint">Hover or focus a legend label to emphasize its line. All available references stay visible.</span></div>
        <a className="execution-move-link" href="#execution-moves">Jump to move analysis ↓</a>
      </div>
      <ReferenceScope benchmarks={benchmarks} />
      <div className="execution-reference-notes">
        <RankedBenchmarkSource
          state={benchmarks.rankedState ?? { manifest: null, loading: false, error: null }}
          summary="Baseline Definitions and Sources"
        >
          <ChartReferenceScope benchmarks={benchmarks} />
          <BenchmarkFootnote />
        </RankedBenchmarkSource>
      </div>
      {games.length >= 2 && <RollingExecChart games={games} benchmarks={benchmarks} />}

      {games.length >= 2 && <PerGameMetricChart
        title={`Actions — per game, ${ROLLING_WINDOW}-game rolling average`}
        games={games}
        series={ACTION_SERIES}
        defaults={["wavedashes"]}
        benchmarks={benchmarks}
        recentActions={actions}
      />}

      <div className="panel">
        <h2>Neutral summary (past {neutral.covered.toLocaleString()} games)</h2>
        {neutral.covered === 0 ? (
          <div className="empty-note">Your most recent games in this filter don't carry neutral counts yet.</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th />
                  <th className="data">Me</th>
                  <th className="data">Opponents</th>
                  <th className="data">Per game</th>
                  <th className="data">My share</th>
                </tr>
              </thead>
              <tbody>
                {neutral.rows.map((r) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td className="data">{r.mine.toLocaleString()}</td>
                    <td className="data">{r.theirs.toLocaleString()}</td>
                    <td className="data">{num(r.perGame, 1)}</td>
                    <td className="data" style={{ color: winRateColor(r.share) }}>{pct(r.share, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h3 className="table-subhead">Ground tech directions</h3>
            <table className="subtable">
              <thead>
                <tr>
                  <th>Tech</th>
                  <th className="data">Me</th>
                  <th className="data">Me / game</th>
                  <th className="data">Me %<br />breakdown</th>
                  <th className="data">Opponents</th>
                  <th className="data">Opp / game</th>
                  <th className="data">Opp %<br />breakdown</th>
                  {([...RANKED_TIERS, "tournament", "pro"] as const).map(source => <th className="data metric-header-wrap" key={source}>{BENCHMARK_LABELS[source]} %<br />breakdown<span className="sample-note">{archiveBenchmarkSample(benchmarks[source], source === "pro")}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {neutral.techRows.map((r, index) => (
                  <tr key={r.label}>
                    <td>{r.label}</td>
                    <td className="data">{r.mine.toLocaleString()}</td>
                    <td className="data">{num(r.perGame, 1)}</td>
                    <td className="data">{pct(r.minePct ?? null, 0)}</td>
                    <td className="data">{r.theirs.toLocaleString()}</td>
                    <td className="data">{num(r.oppPerGame ?? 0, 1)}</td>
                    <td className="data">{pct(r.theirsPct ?? null, 0)}</td>
                    {([...RANKED_TIERS, "tournament", "pro"] as const).map(source => <td className="data" key={source}>{pct(archiveGroundTechBreakdown(benchmarks[source])[index] ?? null, 0)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hint">
              Your most recent {neutral.covered.toLocaleString()} games in this filter — current form, not career
              totals. Share is your count ÷ the game total, so over 50% means you're winning that kind of exchange
              more often than your opponents. The % breakdown columns show the in-place / in / away composition of your ground techs and
              your opponents' ground techs. Benchmark % is the fixed successful-ground-tech mix for {archiveBenchmarkLabel(benchmarks)},
              following the Your character and Opponent character filters.
            </div>
          </>
        )}
      </div>

      <div className="execution-table-comparison">
        <BenchmarkSourceControl value={comparisonSource} onChange={setComparisonSource} />
        <span className="hint">Table highlighting only · differences, not a skill rating.</span>
      </div>
      <div className="panel">
        <h2>Actions per game (past {actions.covered.toLocaleString()} games)</h2>
        {actions.covered === 0 ? (
          <div className="empty-note">Your most recent games in this filter don't carry action counts yet.</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Action</th>
                  <th className="data">Per game</th>
                  <th className="data">Per minute</th>
                  <th className="data">Opp per game</th>
                  {RANKED_TIERS.map(tier => <th key={tier} className="data metric-header-wrap">{BENCHMARK_LABELS[tier]} / game<span className="sample-note">{archiveBenchmarkSample(benchmarks[tier])}</span></th>)}
                  <th className="data metric-header-wrap">Tournament / game<span className="sample-note">{archiveBenchmarkSample(benchmarks.tournament)}</span></th>
                  <th className="data metric-header-wrap">{BENCHMARK_LABELS.pro} / game<span className="sample-note">{archiveBenchmarkSample(benchmarks.pro, true)}</span></th>
                </tr>
              </thead>
              <tbody>
                {actions.rows.map((a) => {
                  const tournamentRate = archiveActionBenchmark(benchmarks.tournament, a.key);
                  const comparisonRate = archiveActionBenchmark(benchmarks[comparisonSource], a.key);
                  const comparisonGames = benchmarks[comparisonSource]?.game_count ?? 0;
                  const comparisonLabel = BENCHMARK_LABELS[comparisonSource];
                  const difference = actionRateDifference(a.perGame, comparisonRate, a.covered, comparisonGames);
                  const localValue = num(a.perGame, 1);
                  return (
                    <tr key={a.key}>
                      <td>{a.label}{a.key === "ledgedashes" && <span className="sample-note">{a.covered} measured games · opponents {a.oppCovered}</span>}</td>
                      <td
                        className={`data ${difference ? `community-diff-${difference.direction}` : ""}`}
                        style={actionRateDifferenceStyle(difference)}
                        title={difference ? `${difference.direction === "above" ? "Higher than" : "Lower than"} the ${comparisonLabel} archive benchmark; highlight intensity reflects the size of the difference` : undefined}
                        aria-label={difference ? `${localValue}, ${difference.direction === "above" ? "higher" : "lower"} than the ${comparisonLabel} archive benchmark` : undefined}
                      >
                        {localValue}
                        {difference && <span className="community-diff-cue" aria-hidden="true">{difference.direction === "above" ? "▲" : "▼"}</span>}
                      </td>
                      <td className="data">{num(a.perMinute, 1)}</td>
                      <td className="data">{num(a.oppPerGame, 1)}</td>
                      {RANKED_TIERS.map(tier => <td className="data" key={tier}>{num(archiveActionBenchmark(benchmarks[tier], a.key), 1)}</td>)}
                      <td className="data">{num(tournamentRate, 1)}</td>
                      <td className="data">{num(archiveActionBenchmark(benchmarks.pro, a.key), 1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="hint">
              Your most recent {actions.covered.toLocaleString()} games in this filter, compared with fixed ranked and tournament per-game benchmarks for {archiveBenchmarkLabel(benchmarks)}.
              Per-minute normalizes your rate for game length; a dash means
              that archive has no qualifying published sample. Your per-game cell is highlighted when it differs
              materially from {BENCHMARK_LABELS[comparisonSource]}; brighter shading means a larger
              difference.
            </div>
            <div className="hint">Ledgedashes use only games with ledge analysis, with separate coverage for you and opponents.
              A dash means no measurement; zero means measured with no ledgedashes. Published action benchmarks do not include ledgedashes.</div>
          </>
        )}
      </div>

      <div className="panel move-analysis-heading" id="execution-moves">
        <div className="panel-heading-row">
          <div>
            <h2 className="panel-title" ref={moveHeading} tabIndex={-1}>Move analysis</h2>
            <div className="hint">
              {selectedCharacterId === null ? "Any of your characters" : `Playing as ${charName(selectedCharacterId)}`} · {selectedOpponentCharacterId === null ? "Any opponent character" : `Against ${charName(selectedOpponentCharacterId)}`}
              {selectedOpponentCode && ` · ${selectedOpponentCode}`}
              {selectedStageId !== null && ` · ${stageName(selectedStageId)}`} · {countNoun(recentGames.length, "recent filtered game")}
            </div>
          </div>
          <div className="panel-controls">
            <label>Move perspective
              <select value={moveSide} onChange={event => setMoveSide(event.target.value === "opp" ? "opp" : "me")}>
                <option value="me">Your offense</option>
                <option value="opp">Opponent offense</option>
              </select>
            </label>
          </div>
        </div>
        {moveSide === "opp" && selectedOpponentCharacterId !== null && (
          <button type="button" className="chip" onClick={() => selectOpponent(null)}>View all opponent characters</button>
        )}
      </div>
      {moveSide === "me" ? (
        <MoveAnalysis games={games} recentGames={recentGames} benchmarks={benchmarks} metric={yourMoveMetric} setMetric={setYourMoveMetric} />
      ) : selectedOpponentCharacterId === null ? (
        <OpponentScouting recentGames={recentGames} onSelect={selectOpponent} />
      ) : (
        <OpponentMoveAnalysis key={selectedOpponentCharacterId} games={games} recentGames={recentGames} demoGames={demoReferenceGames}
          attackerId={selectedOpponentCharacterId} defenderId={selectedCharacterId} stageId={selectedStageId}
          comparisonSource={comparisonSource} metric={opponentMoveMetric} setMetric={setOpponentMoveMetric} />
      )}
      {interactionPanel}
      {moveSide === "me" && <MoveImpactPanel games={games} />}
    </>
  );
}

type MoveAnalysisProps = {
  games: ResolvedGame[];
  recentGames: ResolvedGame[];
  metric: MoveMetricKey;
  setMetric: (metric: MoveMetricKey) => void;
};

function OpponentMoveAnalysis({ demoGames, attackerId, defenderId, stageId, comparisonSource, ...props }: MoveAnalysisProps & {
  demoGames?: ResolvedGame[];
  attackerId: number;
  defenderId: number | null;
  stageId: number | null;
  comparisonSource: ComparisonSource;
}) {
  const benchmarks = useExecutionBenchmarks(props.games.length > 0, demoGames, attackerId, defenderId, stageId);
  return <MoveAnalysis {...props} side="opp" benchmarks={{ ...benchmarks, comparisonSource }} />;
}

function MoveAnalysis({ games, recentGames, benchmarks, metric, setMetric, side = "me" }: MoveAnalysisProps & {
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

function OpponentScouting({ recentGames, onSelect }: { recentGames: ResolvedGame[]; onSelect: (id: number) => void }) {
  const rows = useMemo(() => opponentMoveScouting(recentGames), [recentGames]);
  return <div className="panel">
    <h2>How opponents open you up and take stocks</h2>
    <p className="hint">Grouped by opponent character within your {countNoun(recentGames.length, "latest filtered game")}. Select a character to see up to {ROLLING_WINDOW} recent games against them within your other filters.</p>
    {rows.length === 0 ? <div className="empty-note">No opponent games in this window.</div> : <MatrixScroll><table>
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
        <MatrixScroll><table>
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
        <MatrixScroll><table>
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

function MoveImpactPanel({ games }: { games: ResolvedGame[] }) {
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
          <table>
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
          </table>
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

// ---------------- Game log ----------------

/**
 * Rows rendered before the log is cut off. This is a browsing view, not an
 * archive — the CSV export is the archive — and every row mounts an expandable
 * card, so the old 300 cost real render time to show games nobody scrolled to.
 */
const GAME_LOG_ROWS = 50;

/** Count plus this player's share of the game total, e.g. "13 (57%)". */
const techSuccessLabel = (p: PlayerSide): string => {
  const t = p.techs;
  if (!t) return "—";
  const groundSuccess = t.inPlace + t.toward + t.away;
  const success = groundSuccess + t.wallSuccess;
  const attempts = success + t.missed + t.wallMissed;
  return attempts === 0 ? "—" : `${success}/${attempts} (${pct(success / attempts, 0)})`;
};

const techDirectionLabel = (p: PlayerSide): string => {
  const t = p.techs;
  if (!t) return "—";
  const groundSuccess = t.inPlace + t.toward + t.away;
  return groundSuccess === 0
    ? "—"
    : `${pct(t.inPlace / groundSuccess, 0)} / ${pct(t.toward / groundSuccess, 0)} / ${pct(t.away / groundSuccess, 0)}`;
};

const moveAttemptsLabel = (p: PlayerSide, rec: GameRecord, moveIds: number[]): string =>
  hasCurrentStats(rec)
    ? moveIds.map((moveId) => p.moveStats?.[moveId]?.attempts ?? 0).join("/")
    : "—";

const COMBINED_ACTION_KEYS = new Set<keyof ActionCounts>(["airDodges", "spotDodges", "rolls", "grabs", "ledgeGrabs", "wavedashes", "wavelands"]);

const DETAIL_STATS: { label: string; value: (p: PlayerSide, other: PlayerSide, rec: GameRecord) => string }[] = [
  { label: "Kills/Stocks left", value: (p) => `${int(p.kills)}/${p.stocksRemaining === null ? "—" : int(p.stocksRemaining)}` },
  { label: "Damage done", value: (p) => int(p.totalDamage) },
  { label: "Damage / opening", value: (p) => num(p.damagePerOpening, 1) },
  { label: "Openings / kill", value: (p) => num(p.openingsPerKill, 1) },
  { label: "Airs (F/U/D/N/B)", value: (p, _other, rec) => moveAttemptsLabel(p, rec, [14, 16, 17, 13, 15]) },
  { label: "Smashes (F/U/D)", value: (p, _other, rec) => moveAttemptsLabel(p, rec, [10, 11, 12]) },
  { label: "Tilts (F/U/D)", value: (p, _other, rec) => moveAttemptsLabel(p, rec, [7, 8, 9]) },
  {
    label: "Jabs",
    value: (p, _other, rec) =>
      hasCurrentStats(rec) ? int([2, 3, 4, 5].reduce((sum, moveId) => sum + (p.moveStats?.[moveId]?.attempts ?? 0), 0)) : "—",
  },
  { label: "Neutral (Wins/Counter hits/Beneficial trades)", value: (p) => `${int(p.neutralWins)}/${int(p.counterHits)}/${int(p.beneficialTrades)}` },
  {
    label: "L-cancels",
    value: (p) => {
      const attempts = p.lCancelSuccess + p.lCancelFail;
      return attempts === 0 ? "—" : `${p.lCancelSuccess}/${attempts} (${pct(p.lCancelSuccess / attempts, 0)})`;
    },
  },
  { label: "Tech success", value: techSuccessLabel },
  { label: "Tech dirs (IP/in/away)", value: techDirectionLabel },
  { label: "Inputs / minute", value: (p) => int(p.inputsPerMinute) },
  {
    label: "Landed grabs/Ledge grabs",
    value: (p) => `${int(p.grabSuccess)}/${int(p.actions?.ledgeGrabs ?? null)}`,
  },
  {
    label: "Grab success %",
    value: (p) => {
      const attempts = p.actions?.grabs ?? 0;
      return attempts === 0 ? "—" : `${p.grabSuccess}/${attempts} (${pct(p.grabSuccess / attempts, 0)})`;
    },
  },
  {
    label: "Dodges (Air/Spot/Roll)",
    value: (p) => (["airDodges", "spotDodges", "rolls"] as const).map((key) => int(p.actions?.[key] ?? null)).join("/"),
  },
  {
    label: "Wavedashes/Wavelands",
    value: (p) => `${int(p.actions?.wavedashes ?? null)}/${int(p.actions?.wavelands ?? null)}`,
  },
  ...ACTION_LABELS.filter(({ key }) => !COMBINED_ACTION_KEYS.has(key)).map(({ key, label }) => ({
    label,
    value: (p: PlayerSide) => int(p.actions?.[key] ?? null),
  })),
];

function GameDetailTable({ g }: { g: ResolvedGame }) {
  return (
    <div className="detail-grid">
      <table>
        <thead>
          <tr>
            <th />
            <th className="data">Me — {charName(g.me.characterId)} (P{g.me.port})</th>
            <th className="data">{g.opp.displayName ?? g.opp.connectCode ?? "Opponent"} — {charName(g.opp.characterId)} (P{g.opp.port})</th>
          </tr>
        </thead>
        <tbody>
          {DETAIL_STATS.map((s) => (
            <tr key={s.label}>
              <td>{s.label}</td>
              <td className="data">{s.value(g.me, g.opp, g.rec)}</td>
              <td className="data">{s.value(g.opp, g.me, g.rec)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GameDetail({ g, colSpan }: { g: ResolvedGame; colSpan: number }) {
  return (
    <tr className="detail-row">
      <td colSpan={colSpan}>
        <GameDetailTable g={g} />
      </td>
    </tr>
  );
}

/** Rendered inside Opponents, not as its own tab — see the Opponents view. */
function GameLog({ games, accounts }: { games: ResolvedGame[]; accounts: Account[] }) {
  const recent = useMemo(() => [...games].reverse().slice(0, GAME_LOG_ROWS), [games]);
  // Closed by default: it is the heaviest thing on the tab (every row mounts an
  // expandable card) and the least likely to be what you came for.
  const [logOpen, setLogOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // One account needs no column — every row would say the same thing.
  const showAccount = accounts.length > 1;

  // Connect codes and dates come from the .slp file, i.e. from strangers online:
  // quote every field and defuse leading =+-@ so a crafted tag can't inject a
  // spreadsheet formula or break rows.
  const csvField = (v: string | number): string => {
    const s = String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const exportCsv = () => {
    const header =
      "date,my_code,my_account,my_character,opp_character,opponent_code,stage,mode,result,my_kills,opp_kills,duration_s\n";
    const body = [...games]
      .reverse()
      .map((g) =>
        [
          g.rec.playedAt ?? "",
          g.me.connectCode ?? "",
          g.me.connectCode ? codeShort(accounts, g.me.connectCode) : "",
          charName(g.me.characterId),
          charName(g.opp.characterId),
          g.opp.connectCode ?? "",
          stageName(g.rec.stageId),
          g.rec.gameType,
          g.isWin === null ? "n/a" : g.isWin ? "W" : "L",
          g.me.kills,
          g.opp.kills,
          Math.round(g.rec.durationFrames / 60),
        ]
          .map(csvField)
          .join(","),
      )
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ssbm-games.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (games.length === 0) return <div className="empty-note">No games match the current filters.</div>;
  return (
    <div className="panel">
      {/* Export sits beside the disclosure rather than inside it: the CSV is the
          full filtered set and shouldn't need the table opened to reach. */}
      <div className="panel-disclosure-row">
        <h2 className="panel-disclosure">
          <button aria-expanded={logOpen} aria-controls="game-log" onClick={() => setLogOpen((v) => !v)}>
            Game log
            <span className="panel-disclosure-meta">
              latest {Math.min(GAME_LOG_ROWS, games.length).toLocaleString()} of {games.length.toLocaleString()}
              <span aria-hidden="true">{logOpen ? "▲" : "▼"}</span>
            </span>
          </button>
        </h2>
        <button className="ghost" onClick={exportCsv}>
          Export CSV ({games.length.toLocaleString()})
        </button>
      </div>
      {logOpen && (
      <div id="game-log" className="panel-disclosure-body">
      <table className="game-log-table">
        <thead>
          <tr>
            <th>Date</th>
            {showAccount && <th>Account</th>}
            <th>Matchup</th>
            <th>Opponent</th>
            <th>Stage</th>
            <th>Mode</th>
            <th className="data">Result</th>
            <th className="data">Kills</th>
            <th className="data">Length</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((g) => (
            <Fragment key={g.rec.id}>
              <tr
                className="clickable"
                role="button"
                tabIndex={0}
                aria-expanded={openId === g.rec.id}
                aria-label={`${shortDate(g.date)}, ${charName(g.me.characterId)} versus ${charName(g.opp.characterId)}, ${g.isWin === null ? "no result" : g.isWin ? "win" : "loss"}`}
                onClick={() => setOpenId(openId === g.rec.id ? null : g.rec.id)}
                onKeyDown={(e) => activateOnKey(e, () => setOpenId(openId === g.rec.id ? null : g.rec.id))}
              >
                <td className="data">{shortDate(g.date)}</td>
                {showAccount && (
                  <td title={g.me.connectCode ?? undefined}>
                    {g.me.connectCode ? codeShort(accounts, g.me.connectCode) : "—"}
                  </td>
                )}
                <td>
                  {charName(g.me.characterId)} <span style={{ color: "var(--faint)" }}>vs</span> {charName(g.opp.characterId)}
                </td>
                <td style={{ fontFamily: "var(--font-data)" }}>{g.opp.connectCode ?? "—"}</td>
                <td>{stageName(g.rec.stageId)}</td>
                <td>
                  <span className="badge">{g.rec.gameType}</span>
                </td>
                <td className="data">
                  {g.isWin === null ? (
                    <span
                      className="badge"
                      title={
                        g.selfMatch
                          ? "Both sides are your own accounts — no result to credit either way"
                          : "Indeterminate result (quit-out or very short game)"
                      }
                    >
                      {g.selfMatch ? "self" : "n/a"}
                    </span>
                  ) : g.isWin ? (
                    <span className="wl-pill up">W</span>
                  ) : (
                    <span className="wl-pill down">L</span>
                  )}
                </td>
                <td className="data">
                  {int(g.me.kills)}–{int(g.opp.kills)}
                </td>
                <td className="data">{duration(g.rec.durationFrames / 60)}</td>
              </tr>
              {openId === g.rec.id && <GameDetail g={g} colSpan={showAccount ? 9 : 8} />}
            </Fragment>
          ))}
        </tbody>
      </table>
      <div className="game-log-cards">
        {recent.map((g) => {
          const open = openId === g.rec.id;
          return (
            <article className="game-card" key={g.rec.id}>
              <button className="game-card-toggle" aria-expanded={open} onClick={() => setOpenId(open ? null : g.rec.id)}>
                <span className="game-card-head">
                  <span>{shortDate(g.date)}{showAccount && g.me.connectCode ? ` · ${codeShort(accounts, g.me.connectCode)}` : ""}</span>
                  <span>{duration(g.rec.durationFrames / 60)}</span>
                </span>
                <span className="game-card-main">
                  <span className="game-card-matchup">{charName(g.me.characterId)} vs {charName(g.opp.characterId)}</span>
                  <span className={`game-card-result ${g.isWin === null ? "" : g.isWin ? "up" : "down"}`}>{g.isWin === null ? (g.selfMatch ? "self" : "n/a") : g.isWin ? "W" : "L"}</span>
                </span>
                <span className="game-card-meta">
                  <span>{g.opp.connectCode ?? g.opp.displayName ?? "Unknown opponent"}</span>
                  <span>·</span><span>{stageName(g.rec.stageId)}</span>
                  <span>·</span><span>{int(g.me.kills)}–{int(g.opp.kills)}</span>
                  <span className="badge">{g.rec.gameType}</span>
                </span>
              </button>
              {open && <div className="game-card-detail"><GameDetailTable g={g} /></div>}
            </article>
          );
        })}
      </div>
      {games.length > GAME_LOG_ROWS && (
        <div className="hint">
          Showing latest {GAME_LOG_ROWS} of {games.length.toLocaleString()} — export CSV for the full set.
        </div>
      )}
      <div className="hint">Click a game to see the full stat line for both players.</div>
      </div>
      )}
    </div>
  );
}
