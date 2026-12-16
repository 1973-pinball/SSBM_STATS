import { useMemo, useState } from "react";
import type { ResolvedGame } from "../lib/types";
import { byStage, stageCharMatrix } from "../lib/stats";
import { pct, winRateColor } from "../lib/format";
import { charName, stageName } from "../lib/melee";
import { MatrixLegend, MatrixScroll, MatrixWinRateCell } from "./AnalyticsTable";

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
    <>
    <MatrixScroll label={side === "opp" ? "Win rate by stage and opposing character" : "Win rate by stage and your character"}>
      <table className="matrix">
        <thead>
          <tr>
            <th />
            {chars.map((c) => (
              <th scope="col" key={c}>{charName(c)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s}>
              <th scope="row">{stageName(s)}</th>
              {chars.map((c) => {
                const cell = cells.get(`${s}:${c}`);
                if (!cell || cell.decided === 0) {
                  return (
                    <td key={c} className="cell empty">
                      ·
                    </td>
                  );
                }
                return (
                  <MatrixWinRateCell
                    key={c}
                    winRate={cell.winRate}
                    games={cell.games}
                    minGames={minGames}
                    label={`${stageName(s)} ${side === "opp" ? "versus" : "as"} ${charName(c)}`}
                    onSelect={() => onSelect(s, c, side)}
                    title={`${stageName(s)} ${side === "opp" ? "vs" : "as"} ${charName(c)}: ${cell.wins}–${cell.losses}`}
                  />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </MatrixScroll>
    <MatrixLegend />
    </>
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
        Warmer cells show higher win rates. Select a cell to filter by stage and opponent character.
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
