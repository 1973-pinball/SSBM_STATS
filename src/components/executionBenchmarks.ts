import { useEffect, useState } from "react";
import { BENCHMARK_LABELS, type BenchmarkMetricRow } from "../lib/benchmarkCohorts";
import { RANKED_TIERS, rankedMetricRow, useRankedBenchmarks, type RankedBenchmarkState } from "../lib/rankedBenchmarks";
import type { ResolvedGame } from "../lib/types";
import type { ExecMetricKey } from "../lib/stats";
import { countNoun } from "../lib/format";
import { charName } from "../lib/melee";
import type { ComparisonSource } from "./BenchmarkSourceControl";
import { demoCommunitySnapshot, fetchCommunitySnapshot, type CommunityBenchmarkRow, type CommunityExecutionRow, type CommunityMoveRow } from "../lib/community";
import { fetchArchiveCommunityBenchmarks, fetchArchiveProAggregateAtlasRows, fetchLatestArchiveDataset, type ArchiveRollup } from "../lib/publicArchive";

export type BenchmarkKind = "diamond" | "master" | "community" | "tournament" | "pro";

export const EXECUTION_BENCHMARK_STYLES: { key: BenchmarkKind; label: string; color: string; dash: string }[] = [
  { key: "diamond", label: BENCHMARK_LABELS.diamond, color: "#7cc8f8", dash: "5 3" },
  { key: "master", label: BENCHMARK_LABELS.master, color: "#c6a0f6", dash: "10 4" },
  { key: "community", label: BENCHMARK_LABELS.community, color: "#4fc9c4", dash: "2 5" },
  { key: "tournament", label: BENCHMARK_LABELS.tournament, color: "#e8b54d", dash: "2 3" },
  { key: "pro", label: BENCHMARK_LABELS.pro, color: "#e87fd0", dash: "8 3 2 3" },
];

export interface ExecutionBenchmarks {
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

export function useExecutionBenchmarks(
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

export function archiveBenchmarkLabel(benchmarks: ExecutionBenchmarks): string {
  const offense = benchmarks.characterId === null ? "Offense by all characters" : `${charName(benchmarks.characterId)} offense`;
  const opponent = benchmarks.opponentCharacterId === null ? "all defending characters" : charName(benchmarks.opponentCharacterId);
  return `${offense} against ${opponent}`;
}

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

export function archiveGroundTechBreakdown(row: BenchmarkMetricRow | null): [number | null, number | null, number | null] {
  if (!row) return [null, null, null];
  const { techInPlace, techToward, techAway } = row.metrics;
  const successful = techInPlace + techToward + techAway;
  return successful > 0
    ? [techInPlace / successful, techToward / successful, techAway / successful]
    : [null, null, null];
}

export function executionBenchmarkValue(benchmarks: ExecutionBenchmarks, kind: BenchmarkKind, metric: ExecMetricKey): number | null {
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

export function archiveBenchmarkSample(row: BenchmarkMetricRow | null, includeProCount = false): string {
  if (!row) return "—";
  const games = countNoun(row.game_count, "player-game");
  return includeProCount && row.identified_player_count !== null ? `${games} · ${countNoun(row.identified_player_count, "pro")}` : games;
}
