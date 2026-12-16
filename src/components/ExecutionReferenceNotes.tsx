import { charName, stageName } from "../lib/melee";
import { archiveBenchmarkLabel, EXECUTION_BENCHMARK_STYLES, type BenchmarkKind, type ExecutionBenchmarks } from "./executionBenchmarks";

export function ReferenceScope({ benchmarks, includeCommunity = true }: { benchmarks: ExecutionBenchmarks; includeCommunity?: boolean }) {
  const stage = benchmarks.stageId === null ? "all stages" : `${stageName(benchmarks.stageId)} for Diamond and Master, all stages for Tournament and Pro`;
  const communityScope = benchmarks.characterId === null ? "offense by all characters" : `${charName(benchmarks.characterId)} offense`;
  return <p className="hint reference-scope">
    <strong>Historical references</strong> · {archiveBenchmarkLabel(benchmarks)} · {stage} · all available dates.
    {includeCommunity && <> SSBMStats Community covers {communityScope} against all defending characters, all stages.</>}
  </p>;
}

export function BenchmarkAvailability({ benchmarks, available, context = "this metric and filter" }: {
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

export function ChartReferenceScope({ benchmarks }: { benchmarks: ExecutionBenchmarks }) {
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

export function BenchmarkFootnote() {
  return <ul className="execution-chart-method">
    <li><strong>Local filters:</strong> Date, mode, account, and opponent code apply to your replays. References use their full available dates and their own source criteria.</li>
    <li><strong>Reference lines:</strong> Fixed benchmarks.</li>
    <li><strong>Missing data:</strong> No qualifying published sample; no broader fallback.</li>
  </ul>;
}
