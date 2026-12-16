import { useMemo } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, ReferenceLine, CartesianGrid,
} from "recharts";
import type { Account, Filters, GameType, ResolvedGame, ResolvedTeamGame } from "../lib/types";
import { codeLabel } from "../lib/types";
import { overview, rollingWinRate, byMyCharacter, gamesPerWeek, byMode, byAccount, applyFilters, ROLLING_WINDOW } from "../lib/stats";
import { pct, num, int, duration, winRateColor, shortDate, hoursLabel } from "../lib/format";
import { charName } from "../lib/melee";
import { Kpi } from "./Kpi";
import { ShareCard } from "./ShareCard";
import { RecordsCard } from "./RecordsCard";
import { axisStyle, tooltipStyle, gridStyle, dayTick } from "./chartStyle";
import "./AnalyticsTable.css";

interface Props {
  games: ResolvedGame[]; // filtered
  allGames: ResolvedGame[]; // unfiltered (for prior-window delta)
  teamGames: ResolvedTeamGame[]; // filtered 2v2s — hours played spans both formats
  filters: Filters;
  accounts: Account[];
  onSelectMyCharacter: (id: number) => void;
  onSelectMode: (modes: GameType[] | null) => void;
  onSelectAccount: (code: string | null) => void;
}

export function Overview({
  games, allGames, teamGames, filters, accounts, onSelectMyCharacter, onSelectMode, onSelectAccount,
}: Props) {
  const stats = useMemo(() => overview(games, allGames, filters), [games, allGames, filters]);
  const rolling = useMemo(() => rollingWinRate(games), [games]);
  const chars = useMemo(() => byMyCharacter(games), [games]);
  const main = chars[0];
  const weeks = useMemo(() => gamesPerWeek(games), [games]);
  // Mode breakdown ignores the mode filter itself so all sections stay visible.
  const modes = useMemo(
    () => byMode(applyFilters(allGames, { ...filters, gameTypes: null })),
    [allGames, filters],
  );
  // Same reasoning for accounts: the point of the panel is comparing them, so
  // it applies every filter except the account one.
  const accountRows = useMemo(
    () => byAccount(applyFilters(allGames, { ...filters, accountCode: null })),
    [allGames, filters],
  );

  const delta =
    stats.prevWinRate !== null && stats.winRate !== null ? (stats.winRate - stats.prevWinRate) * 100 : null;
  const rollingLatest = rolling.at(-1);
  const rollingPrior = rolling.length > ROLLING_WINDOW ? rolling[rolling.length - (ROLLING_WINDOW + 1)] : rolling[0];
  const rollingChange = rollingLatest && rollingPrior ? rollingLatest.winRate - rollingPrior.winRate : null;
  const latestWeek = weeks.at(-1);
  const priorWeek = weeks.length > 1 ? weeks[weeks.length - 2] : null;

  // Hours span both formats — the only KPI here that counts 2v2 time.
  const hours = useMemo(() => {
    let frames = 0;
    for (const g of games) frames += g.rec.durationFrames;
    for (const g of teamGames) frames += g.rec.durationFrames;
    return frames / 60 / 3600;
  }, [games, teamGames]);

  return (
    <>
      <div className="kpi-strip overview-kpis">
        <Kpi label="Games" value={int(stats.games)} />
        <Kpi
          label="Win rate"
          value={pct(stats.winRate)}
          context={`${int(stats.wins)} W · ${int(stats.losses)} L`}
          delta={delta !== null ? `${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pts vs prior` : undefined}
          deltaDir={delta === null ? undefined : delta >= 0 ? "up" : "down"}
        />
        <Kpi label="Kills / game" value={num(stats.killsPerGame, 2)} />
        <Kpi label="Most played" value={main ? charName(main.characterId) : "—"} context={main && `${int(main.games)} games`} />
        <Kpi label="Hours played" value={hoursLabel(hours)} />
      </div>

      <div className="grid-2">
        <div className="panel">
          <h2>Win rate — rolling {ROLLING_WINDOW} games</h2>
          {rolling.length < 2 ? (
            <div className="empty-note">Not enough decided games yet.</div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={rolling} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="wr-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...gridStyle} />
                <XAxis
                  dataKey="date"
                  tick={axisStyle}
                  tickLine={false}
                  axisLine={{ stroke: "var(--line)" }}
                  minTickGap={48}
                  tickFormatter={dayTick}
                />
                <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={axisStyle} tickLine={false} axisLine={false} unit="%" />
                <ReferenceLine y={50} stroke="var(--faint)" strokeDasharray="4 4" />
                <Tooltip {...tooltipStyle} labelFormatter={(v) => dayTick(String(v))} formatter={(v) => [`${Number(v).toFixed(1)}%`, "win rate"]} />
                <Area type="monotone" dataKey="winRate" stroke="var(--accent)" strokeWidth={2} fill="url(#wr-fill)" dot={false} />
                </AreaChart>
              </ResponsiveContainer>
              <div className="chart-meta" aria-label="Rolling win-rate summary">
                <span>Latest <b>{rollingLatest?.winRate.toFixed(1)}%</b></span>
                {rollingChange !== null && (
                  <span className={rollingChange >= 0 ? "positive" : "negative"}>
                    {rollingChange >= 0 ? "+" : ""}{rollingChange.toFixed(1)} pts vs {ROLLING_WINDOW} games earlier
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        <div className="panel">
          <h2>Games per week</h2>
          {weeks.length === 0 ? (
            <div className="empty-note">No dated games.</div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={weeks} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid {...gridStyle} />
                <XAxis
                  dataKey="week"
                  tick={axisStyle}
                  tickLine={false}
                  axisLine={{ stroke: "var(--line)" }}
                  minTickGap={48}
                  tickFormatter={dayTick}
                />
                <YAxis tick={axisStyle} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip
                  {...tooltipStyle}
                  cursor={{ fill: "var(--panel-2)", opacity: 0.5 }}
                  labelFormatter={(v) => `Week of ${dayTick(String(v))}`}
                  formatter={(v) => [Number(v).toLocaleString(), "games"]}
                />
                <Bar dataKey="games" fill="var(--accent-dim)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              <div className="chart-meta" aria-label="Weekly games summary">
                <span>Latest week <b>{latestWeek?.games.toLocaleString()}</b> games</span>
                {latestWeek && priorWeek && (
                  <span className={latestWeek.games >= priorWeek.games ? "positive" : "negative"}>
                    {latestWeek.games - priorWeek.games >= 0 ? "+" : ""}{latestWeek.games - priorWeek.games} vs prior week
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <details className="panel overview-more-stats">
        <summary>More stats</summary>
        <div className="kpi-strip overview-kpis">
          <Kpi label="Total kills" value={int(stats.totalKills)} />
          <Kpi label="Deaths / game" value={num(stats.deathsPerGame, 2)} />
          <Kpi label="Damage / game" value={int(stats.damagePerGame)} />
          <Kpi label="Avg length" value={duration(stats.avgGameSeconds)} />
          <Kpi
            label="Streak"
            value={stats.currentStreak ? `${stats.currentStreak.kind}${stats.currentStreak.length}` : "—"}
            accent={stats.currentStreak && stats.currentStreak.kind === "W" && stats.currentStreak.length >= 5 ? "gold" : undefined}
          />
        </div>
      </details>

      {/* Only meaningful with more than one account, and only once the filtered
          window actually contains two — a 30-day view of a dormant alt would
          otherwise render a one-row table that explains nothing. */}
      {accounts.length > 1 && accountRows.length > 1 && (
        <div className="panel">
          <h2>By account</h2>
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th className="data">Games</th>
                <th className="data">W–L</th>
                <th className="data">Win rate</th>
                <th className="data">Kills / game</th>
                <th className="data">Deaths / game</th>
                <th>Most played</th>
                <th className="data">Last played</th>
              </tr>
            </thead>
            <tbody>
              {accountRows.map((row) => (
                <tr
                  key={row.code}
                  style={filters.accountCode === row.code ? { background: "var(--panel-2)" } : undefined}
                >
                  <th scope="row" className="analytics-row-heading">
                    <button
                      className="analytics-row-action"
                      aria-label={`Filter to ${codeLabel(accounts, row.code)}`}
                      aria-pressed={filters.accountCode === row.code}
                      onClick={() => onSelectAccount(filters.accountCode === row.code ? null : row.code)}
                    >{codeLabel(accounts, row.code)}</button>
                  </th>
                  <td className="data">{row.games.toLocaleString()}</td>
                  <td className="data">
                    <span className="up">{row.wins}</span>–<span className="down">{row.losses}</span>
                  </td>
                  <td className="data" style={{ color: winRateColor(row.winRate) }}>{pct(row.winRate)}</td>
                  <td className="data">{num(row.killsPerGame, 2)}</td>
                  <td className="data">{num(row.deathsPerGame, 2)}</td>
                  <td>{row.topCharacter === null ? "—" : charName(row.topCharacter)}</td>
                  <td className="data">{shortDate(row.lastPlayed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint">
            Select an account to filter the dashboard. Select it again to show all accounts.
          </div>
        </div>
      )}

      <div className="panel">
        <h2>By mode</h2>
        <table>
          <thead>
            <tr>
              <th>Mode</th>
              <th className="data">Games</th>
              <th className="data">W–L</th>
              <th className="data">Win rate</th>
              <th className="data">Kills / game</th>
              <th className="data">Deaths / game</th>
              <th className="data">Avg length</th>
            </tr>
          </thead>
          <tbody>
            {modes.map((row) => {
              const active = row.mode === "overall"
                ? filters.gameTypes === null
                : filters.gameTypes?.includes(row.mode) ?? false;
              const modeSelection: GameType[] | null = row.mode === "overall" ? null : [row.mode];
              return (
                <tr
                  key={row.mode}
                  style={active ? { background: "var(--panel-2)" } : undefined}
                >
                  <th scope="row" className="analytics-row-heading">
                    <button
                      className="analytics-row-action"
                      aria-label={row.mode === "overall" ? "Clear mode filter" : `Filter to ${row.mode}`}
                      aria-pressed={active}
                      style={{ textTransform: "capitalize" }}
                      onClick={() => onSelectMode(modeSelection)}
                    >{row.mode}</button>
                  </th>
                  <td className="data">{row.games.toLocaleString()}</td>
                  <td className="data">
                    <span className="up">{row.wins}</span>–<span className="down">{row.losses}</span>
                  </td>
                  <td className="data" style={{ color: winRateColor(row.winRate) }}>{pct(row.winRate)}</td>
                  <td className="data">{num(row.killsPerGame, 2)}</td>
                  <td className="data">{num(row.deathsPerGame, 2)}</td>
                  <td className="data">{duration(row.avgGameSeconds)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="hint">Select a mode to filter the dashboard. Overall clears the mode filter.</div>
      </div>

      <div className="panel">
        <h2>By my character</h2>
        <table>
          <thead>
            <tr>
              <th>Character</th>
              <th className="data">Games</th>
              <th className="data">% of games</th>
              <th className="data">W–L</th>
              <th className="data">Win rate</th>
              <th className="data">Kills / game</th>
              <th className="data">Deaths / game</th>
              <th className="data">Inputs / min</th>
              <th className="data">L-cancel</th>
            </tr>
          </thead>
          <tbody>
            {chars.map((row) => (
              <tr key={row.characterId}>
                <th scope="row" className="analytics-row-heading">
                  <button
                    className="analytics-row-action"
                    aria-label={`Filter to ${charName(row.characterId)}`}
                    aria-pressed={filters.myCharacter === row.characterId}
                    onClick={() => onSelectMyCharacter(row.characterId)}
                  >{charName(row.characterId)}</button>
                </th>
                <td className="data">{row.games.toLocaleString()}</td>
                <td className="data">{pct(row.games / stats.games)}</td>
                <td className="data">
                  <span className="wl-pill">
                    <span className="up">{row.wins}</span>–<span className="down">{row.losses}</span>
                  </span>
                </td>
                <td className="data">{pct(row.winRate)}</td>
                <td className="data">{num(row.killsPerGame, 2)}</td>
                <td className="data">{num(row.deathsPerGame, 2)}</td>
                <td className="data">{int(row.inputsPerMinute)}</td>
                <td
                  className="data"
                  style={row.lCancelAttempts < 100 ? { opacity: 0.55 } : undefined}
                  title={row.lCancelAttempts ? `${row.lCancelAttempts.toLocaleString()} attempts` : undefined}
                >
                  {pct(row.lCancelPct)}
                  {row.lCancelAttempts > 0 && <span className="sample-note">{row.lCancelAttempts.toLocaleString()} att.</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hint">
          Select a character to filter the dashboard. L-cancel rates cover the whole filtered history. Rows with fewer than
          100 attempts are faded.
        </div>
      </div>

      <ShareCard games={games} teamGames={teamGames} />
      <RecordsCard games={games} teamGames={teamGames} />
    </>
  );
}
