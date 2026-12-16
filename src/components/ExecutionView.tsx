import { Fragment, useMemo, useRef, useState } from "react";
import { BENCHMARK_LABELS } from "../lib/benchmarkCohorts";
import { RANKED_TIERS } from "../lib/rankedBenchmarks";
import type { ResolvedGame } from "../lib/types";
import { executionSummary, ROLLING_WINDOW, actionAverages, stockTimingSummary, neutralSummary, type ExecutionSummary, type MoveMetricKey } from "../lib/stats";
import { pct, num, int, winRateColor, countNoun } from "../lib/format";
import { charName, stageName } from "../lib/melee";
import { Kpi } from "./Kpi";
import { RankedBenchmarkSource } from "./RankedBenchmarkSource";
import { BenchmarkSourceControl, type ComparisonSource } from "./BenchmarkSourceControl";
import { Interactions } from "./Interactions";
import { MatrixScroll } from "./AnalyticsTable";
import { archiveBenchmarkLabel, archiveBenchmarkSample, archiveGroundTechBreakdown, useExecutionBenchmarks } from "./executionBenchmarks";
import { BenchmarkFootnote, ChartReferenceScope, ReferenceScope } from "./ExecutionReferenceNotes";
import { MoveAnalysis, MoveImpactPanel, OpponentMoveAnalysis, OpponentScouting } from "./ExecutionMoves";
import { ACTION_SERIES, actionRateDifference, actionRateDifferenceStyle, archiveActionBenchmark } from "./executionMetrics";
import { PerGameMetricChart, RollingExecChart } from "./ExecutionTrends";
import "./Execution.css";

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
        <Kpi label={`Avg KO % — last ${recentGames.length} games`} value={kpiPctValue(stockTiming.avgKoPct, 1)} delta={countNoun(stockTiming.kos, "move-attributed KO")} />
        <Kpi label={`Avg death % — last ${recentGames.length} games`} value={kpiPctValue(stockTiming.avgDeathPct, 1)} delta={countNoun(stockTiming.deaths, "move-attributed death")} />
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
      <p className="hint stock-percent-method">Average damage percent at move-attributed stock losses. Unattributed stock losses are excluded. Avg KO % is your opponents’ percent when you take a stock. Avg death % is your percent when they take one.</p>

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
            <MatrixScroll label="Neutral exchanges"><table>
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
            </table></MatrixScroll>
            <h3 className="table-subhead">Ground tech directions</h3>
            <MatrixScroll label="Ground tech direction comparisons"><table className="subtable">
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
            </table></MatrixScroll>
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
            <MatrixScroll label="Actions per game comparisons"><table>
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
            </table></MatrixScroll>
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
