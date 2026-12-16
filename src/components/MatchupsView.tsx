import { useMemo, useState } from "react";
import type { ResolvedGame } from "../lib/types";
import { byOppCharacter, matchupMatrix, type MatchupCell } from "../lib/stats";
import { countNoun, num, pct, winRateColor } from "../lib/format";
import { charName } from "../lib/melee";
import { MatrixLegend, MatrixScroll, MatrixWinRateCell } from "./AnalyticsTable";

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
        <MatrixScroll label="Matchup matrix">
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
                      return <td key={oc} className="matrix-action-cell">
                        <button type="button" className={`matchup-stock-button${color ? " shaded" : ""}${small ? " small-sample" : ""}`}
                          style={color ? { background: color } : undefined}
                          aria-label={`${charName(mc)} versus ${charName(oc)}, ${metricLabel} ${spoken}, ${count}${small ? ", small sample" : ""}. Filter to this matchup.`}
                          onClick={() => onSelect(mc, oc)}>
                          {display}<span className="n">{count}</span>
                          {small && <span className="n">Small sample</span>}
                        </button>
                      </td>;
                    }
                    return (
                      <MatrixWinRateCell
                        key={oc}
                        winRate={cell.winRate}
                        games={cell.games}
                        minGames={minGames}
                        label={`${charName(mc)} versus ${charName(oc)}`}
                        onSelect={() => onSelect(mc, oc)}
                        title={`${charName(mc)} vs ${charName(oc)}: ${cell.wins}–${cell.losses}`}
                      />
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
