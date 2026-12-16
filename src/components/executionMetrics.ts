import type { CSSProperties } from "react";
import type { BenchmarkMetricRow } from "../lib/benchmarkCohorts";
import type { CommunityExecutionRow } from "../lib/community";
import { ledgedashCount, type MoveMetricKey } from "../lib/stats";
import { ACTION_LABELS, type ActionCounts, type ResolvedGame } from "../lib/types";
import type { BenchmarkKind, ExecutionBenchmarks } from "./executionBenchmarks";

export interface SeriesDef {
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

export const ACTION_SERIES: SeriesDef[] = [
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

export function archiveActionBenchmark(row: BenchmarkMetricRow | null, key: string): number | null {
  if (!row || row.game_count <= 0) return null;
  if (key === "techInPlace") return row.metrics.techInPlace / row.game_count;
  if (key === "techIn") return row.metrics.techToward / row.game_count;
  if (key === "techAway") return row.metrics.techAway / row.game_count;
  if (!(key in ACTION_COLORS)) return null;
  const value = row.metrics.actions?.[key as keyof ActionCounts];
  return value === undefined ? null : value / row.game_count;
}

export function actionBenchmarkValue(benchmarks: ExecutionBenchmarks, kind: BenchmarkKind, key: string): number | null {
  if (kind === "community") return communityActionBenchmark(benchmarks.communityExecution, key);
  return archiveActionBenchmark(benchmarks[kind], key);
}

export function actionRateDifference(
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

export function actionRateDifferenceStyle(difference: ReturnType<typeof actionRateDifference>): CSSProperties | undefined {
  if (!difference) return undefined;
  return {
    "--diff-bg": String(0.06 + difference.strength * 0.28),
    "--diff-border": String(0.18 + difference.strength * 0.42),
  } as CSSProperties;
}

export const MOVE_METRIC_CHOICES: { key: MoveMetricKey; label: string; unit: string; digits: number }[] = [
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
