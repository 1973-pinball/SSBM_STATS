import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({ configFile: false, envDir: false,
  server: { middlewareMode: true, hmr: false }, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] } });
const previousTimezone = process.env.TZ;
try {
  const { applyFilters, applyTeamFilters, customRangeError, overview, statCardData, gamesPerWeek, resolveGames } = await server.ssrLoadModule("/src/lib/stats.ts");
  const { DEFAULT_FILTERS } = await server.ssrLoadModule("/src/lib/types.ts");
  const makeGame = (id, date, characterId = 9) => ({
    rec: { id, stageId: 31, gameType: "direct", durationFrames: 3600 },
    me: { characterId, connectCode: "ME#1", displayName: "Player", kills: 1, totalDamage: 100 },
    opp: { characterId: 2, connectCode: "OPP#1", displayName: "Opponent", kills: 1 },
    isWin: true, date, selfMatch: false,
  });
  const asTeam = (g) => ({ ...g, teammate: { connectCode: "TEAM#1" }, opps: [g.opp, { characterId: 15, connectCode: "OPP#2" }] });
  const ids = (games) => games.map((g) => g.rec.id);

  // Local calendar boundaries must include the whole end day, even on 23/25-hour
  // DST days. Repeat outside the US so no UTC or fixed-offset assumption slips in.
  for (const timezone of ["America/New_York", "UTC", "Pacific/Auckland"]) {
    process.env.TZ = timezone;
    for (const weekDates of [
      ["2026-03-01", "2026-03-08", "2026-03-15", "2026-03-22"],
      ["2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15"],
      ["2026-12-27", "2027-01-03", "2027-01-10", "2027-01-17"],
    ]) {
      const first = makeGame("first", new Date(`${weekDates[0]}T12:00:00`));
      const last = makeGame("last", new Date(`${weekDates.at(-1)}T12:00:00`));
      assert.deepEqual(gamesPerWeek([last, first, first, makeGame("undated", null)]),
        weekDates.map((week, index) => ({ week, games: index === 0 ? 2 : index === 3 ? 1 : 0 })),
        `${timezone}: zero-game weeks remain visible across DST and year boundaries, with unsorted input`);
      assert.deepEqual(gamesPerWeek([first]), [{ week: weekDates[0], games: 1 }],
        "one dated week has no invented leading or trailing history");
    }
    assert.deepEqual(gamesPerWeek([
      makeGame("saturday", new Date(2026, 2, 7, 23, 59, 59)),
      makeGame("sunday", new Date(2026, 2, 8, 0)),
    ]), [{ week: "2026-03-01", games: 1 }, { week: "2026-03-08", games: 1 }],
    `${timezone}: weekly buckets still begin on local Sunday`);
    for (const [month, day] of [[3, 8], [11, 1]]) {
      const dayString = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const games = [
        makeGame("before", new Date(2026, month - 1, day, 0, 0, 0, -1)),
        makeGame("start", new Date(2026, month - 1, day, 0)),
        makeGame("end", new Date(2026, month - 1, day, 23, 59, 59, 999)),
        makeGame("after", new Date(2026, month - 1, day + 1, 0)),
        makeGame("undated", null),
      ];
      const filters = { ...DEFAULT_FILTERS, range: "custom", rangeStart: dayString, rangeEnd: dayString };
      assert.deepEqual(ids(applyFilters(games, filters)), ["start", "end"], `${timezone}: inclusive singles date range`);
      assert.deepEqual(ids(applyTeamFilters(games.map(asTeam), filters)), ["start", "end"], `${timezone}: same teams date range`);
      assert.equal(overview(applyFilters(games, filters), games, filters).prevWinRate, null, "custom range has no implied prior window");
      assert.equal(applyFilters(games, { ...filters, rangeEnd: null }).length, 0, "incomplete custom dates never show all games");
      assert.equal(applyFilters(games, { ...filters, rangeStart: "2026-12-31" }).length, 0, "reversed dates never show all games");
      assert.equal(applyFilters(games, { ...filters, myCharacter: 2 }).length, 0, "custom dates compose with character filters");
      assert.deepEqual(ids(applyFilters(games, { ...filters, day: dayString, rangeStart: "2026-12-31" })), ["start", "end"], "picked day retains precedence");
    }
  }
  process.env.TZ = "America/New_York";
  const midnight = { ...DEFAULT_FILTERS, range: "custom", rangeStart: "2026-03-08", rangeEnd: "2026-03-08" };
  assert.deepEqual(ids(applyFilters([
    makeGame("previous-local-day", new Date("2026-03-08T04:59:59Z")),
    makeGame("start-local-day", new Date("2026-03-08T05:00:00Z")),
    makeGame("end-local-day", new Date("2026-03-09T03:59:59Z")),
    makeGame("next-local-day", new Date("2026-03-09T04:00:00Z")),
  ], midnight)), ["start-local-day", "end-local-day"], "UTC timestamps are filtered by local calendar day");
  assert.equal(customRangeError("2024-02-29", "2024-02-29"), null);
  assert.ok(customRangeError("2026-02-29", "2026-03-01"), "reject impossible calendar dates");
  assert.ok(customRangeError("2026-02-30", "2026-03-01"));
  assert.ok(customRangeError("2026-11-02", "2026-11-01"));
  assert.ok(customRangeError(null, null));

  const cardGames = [9, 9, 9, 2, 2, 15].map((character, i) => makeGame(String(i), new Date(2026, 10, 1, 12, i * 5), character));
  const card = statCardData(cardGames);
  assert.deepEqual(card.mainChar, { id: 9, games: 3 });
  assert.deepEqual(card.secondaryChar, { id: 2, games: 2 });
  assert.equal(statCardData(applyFilters(cardGames, { ...DEFAULT_FILTERS, myCharacter: 9 })).secondaryChar, null, "one-character view has no invented secondary");
  assert.equal(statCardData([]).secondaryChar, null);
  assert.deepEqual(gamesPerWeek([]), []);
  assert.deepEqual(gamesPerWeek([makeGame("undated", null), makeGame("invalid", new Date("invalid"))]), [],
    "no calendar weeks are invented without valid dated games");
  const { generateDemoRecords, DEMO_ACCOUNTS } = await server.ssrLoadModule("/src/lib/demo.ts");
  const demoGames = resolveGames(generateDemoRecords(), new Set(DEMO_ACCOUNTS.map(account => account.code)));
  const demoWeeks = gamesPerWeek(demoGames);
  assert.ok(demoWeeks.length > 1, "demo weekly chart retains its history");
  assert.equal(demoWeeks.reduce((sum, week) => sum + week.games, 0), demoGames.filter(game => game.date).length,
    "filling gaps preserves every dated demo game exactly once");
  const { FilterBar } = await server.ssrLoadModule("/src/components/FilterBar.tsx");
  const teamGames = [2, 20, 15, 15, 15].map((character, i) => asTeam(makeGame(`team-${i}`, null, character)));
  const characterOptions = (format) => {
    const markup = renderToStaticMarkup(createElement(FilterBar, {
      filters: { ...DEFAULT_FILTERS, format },
      setFilters() {},
      games: cardGames,
      teamGames,
      hasTeamGames: true,
      accounts: [],
      cpuGameCount: 1,
    }));
    assert.doesNotMatch(markup, /All filters|\bhidden=""/, "filter controls render without a disclosure");
    for (const label of ["Format", "Day", "Stage", "Opponent code", "Mode", "CPU games"]) {
      assert.ok(markup.includes(label), `${format}: ${label} renders initially`);
    }
    if (format === "teams") assert.match(markup, /Teammate/, "teammate filter renders in Teams");
    const select = markup.match(/<label>\s*Your character\s*<select[^>]*>([\s\S]*?)<\/select>/)?.[1];
    assert.ok(select, "Your character dropdown renders");
    return Array.from(select.matchAll(/<option[^>]*>([^<]*)<\/option>/g), match => match[1]);
  };
  assert.deepEqual(characterOptions("singles"), ["Any character", "Marth", "Fox", "Jigglypuff"]);
  assert.deepEqual(characterOptions("teams"), ["Any character", "Jigglypuff", "Falco", "Fox"]);
  console.log("Custom date ranges, zero-game calendar weeks, player-card secondary, filter visibility, and character dropdown order verified.");
} finally {
  if (previousTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = previousTimezone;
  await server.close();
}
