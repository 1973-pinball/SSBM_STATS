import { Fragment, useId, useMemo, useState } from "react";
import { ACTION_LABELS, codeShort, hasCurrentStats, type Account, type ActionCounts, type GameRecord, type PlayerSide, type ResolvedGame } from "../lib/types";
import { duration, int, num, pct, shortDate } from "../lib/format";
import { charName, stageName } from "../lib/melee";
import { MatrixScroll } from "./AnalyticsTable";
import { DisclosurePanel } from "./DisclosurePanel";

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
              <th scope="row" className="analytics-row-heading">{s.label}</th>
              <td className="data">{s.value(g.me, g.opp, g.rec)}</td>
              <td className="data">{s.value(g.opp, g.me, g.rec)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GameDetail({ g, colSpan, id }: { g: ResolvedGame; colSpan: number; id: string }) {
  return (
    <tr className="detail-row">
      <td colSpan={colSpan} id={id}>
        <GameDetailTable g={g} />
      </td>
    </tr>
  );
}

/** Rendered inside Opponents, not as its own tab — see the Opponents view. */
export function GameLog({ games, accounts }: { games: ResolvedGame[]; accounts: Account[] }) {
  const recent = useMemo(() => [...games].reverse().slice(0, GAME_LOG_ROWS), [games]);
  const [openId, setOpenId] = useState<string | null>(null);
  const detailPrefix = useId();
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
    <DisclosurePanel heading="Game log" meta={`Latest ${recent.length.toLocaleString()} of ${games.length.toLocaleString()}`}
      action={<button type="button" className="ghost" onClick={exportCsv}>
          Export CSV ({games.length.toLocaleString()})
        </button>}
    >
      <MatrixScroll label="Game log">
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
          {recent.map((g, index) => {
            const open = openId === g.rec.id;
            const detailsId = `${detailPrefix}-${index}`;
            return (
            <Fragment key={g.rec.id}>
              <tr>
                <td className="data">{shortDate(g.date)}</td>
                {showAccount && (
                  <td title={g.me.connectCode ?? undefined}>
                    {g.me.connectCode ? codeShort(accounts, g.me.connectCode) : "—"}
                  </td>
                )}
                <th scope="row" className="analytics-row-heading">
                  <button type="button" className="analytics-row-action" aria-expanded={open}
                    aria-controls={open ? detailsId : undefined}
                    aria-label={`Game details for ${charName(g.me.characterId)} versus ${charName(g.opp.characterId)}, ${shortDate(g.date)}`}
                    onClick={() => setOpenId(open ? null : g.rec.id)}
                  >
                    {charName(g.me.characterId)} vs {charName(g.opp.characterId)}
                  </button>
                </th>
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
              {open && <GameDetail g={g} colSpan={showAccount ? 9 : 8} id={detailsId} />}
            </Fragment>
            );
          })}
        </tbody>
      </table>
      </MatrixScroll>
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
      <div className="hint">Select a matchup to see the full stat line for both players.</div>
    </DisclosurePanel>
  );
}
