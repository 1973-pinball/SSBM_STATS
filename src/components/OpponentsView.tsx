import { useMemo, useState } from "react";
import type { Account, ResolvedGame } from "../lib/types";
import { byOpponent, computeSets, setsSummary, type GameSet, type SetsSummary } from "../lib/stats";
import { int, num, pct, shortDate, winRateColor } from "../lib/format";
import { charName } from "../lib/melee";
import { MatrixScroll } from "./AnalyticsTable";
import { DisclosurePanel } from "./DisclosurePanel";
import { GameLog } from "./GameLog";
import { Kpi } from "./Kpi";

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
  if (s.sets === 0) return null;
  const recent = [...sets].reverse().slice(0, 15);
  return (
    <DisclosurePanel heading="Recent sets" meta={`Latest ${recent.length.toLocaleString()} of ${s.sets.toLocaleString()}`}>
      <MatrixScroll label="Recent sets">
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
            <tr key={`${set.oppCode}-${set.start?.getTime() ?? i}`}>
              <td className="data">{shortDate(set.start)}</td>
              <th scope="row" className="analytics-row-heading">
                <button type="button" className="analytics-row-action" onClick={() => onSelect(set.oppCode)} aria-label={`Filter to opponent ${set.oppCode}`}>{set.oppCode}</button>
                {set.oppName && <span className="analytics-secondary-label"> · {set.oppName}</span>}
              </th>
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
      </MatrixScroll>
      <div className="hint">
        A set is consecutive games against the same opponent, best of three — it ends when someone reaches two wins,
        and the next game starts a new one. A 20-minute gap also ends it, and a trailing set nobody won is not
        counted. Select an opponent code to filter the dashboard.
      </div>
    </DisclosurePanel>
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
          aria-label="Search opponents by code or name"
          style={{
            background: "var(--panel-2)",
            border: "1px solid var(--line)",
            borderRadius: 8,
            color: "var(--text)",
            padding: "7px 10px",
            fontFamily: "var(--font-data)",
            fontSize: 12,
            width: "min(240px, 100%)",
          }}
        />
      </div>
      <MatrixScroll label="Opponents by games played">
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
            <tr key={r.code}>
              <th scope="row" className="analytics-row-heading">
                <button type="button" className="analytics-row-action" onClick={() => onSelect(r.code)} aria-label={`Filter to opponent ${r.code}`}>{r.code}</button>
              </th>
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
      </MatrixScroll>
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
        Select an opponent code to filter the dashboard.
      </div>
    </div>
    </>
  );
}
