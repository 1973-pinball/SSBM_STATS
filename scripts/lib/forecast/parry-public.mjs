import path from "node:path";
import { digest, readJson, writeJson } from "./local.mjs";

const transport = "parry-gg-public-brackets-v1";
const uuid = (value) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const slug = (value) => typeof value === "string" && /^[a-z0-9-]+$/.test(value);
const positive = (value) => /^[1-9]\d*$/.test(String(value ?? ""));
const seconds = (date) => Number.isSafeInteger(date?.seconds) && date.seconds > 0 ? date.seconds : null;
const complete = 4;

async function observation(cacheDir, request, fetchData) {
  const key = digest(JSON.stringify(request));
  const file = path.join(cacheDir, `${key}.json`);
  const saved = await readJson(file, null);
  if (saved) {
    if (JSON.stringify(saved.request) !== JSON.stringify(request)
      || saved.responseHash !== digest(JSON.stringify(saved.data)) || !Number.isFinite(Date.parse(saved.fetchedAt))) {
      throw new Error(`Parry import receipt failed verification for ${request.url}`);
    }
    return saved;
  }
  const data = await fetchData();
  const receipt = { request, fetchedAt: new Date().toISOString(), responseHash: digest(JSON.stringify(data)), data };
  await writeJson(file, receipt);
  return receipt;
}

function readPage(html) {
  const match = html.match(/<script>window\.__remixContext = (\{[^]*?\});?<\/script>/);
  if (!match) throw new Error("Parry page has no bracket data");
  const loaders = Object.values(JSON.parse(match[1]).state?.loaderData ?? {});
  const pages = loaders.filter((row) => row?.event && row?.tournament);
  if (pages.length !== 1) throw new Error("Parry page has ambiguous event data");
  return pages[0];
}

function identity(eventEntrant) {
  const entrant = eventEntrant?.entrant;
  if (!entrant?.id) return null;
  const [user] = entrant.usersList ?? [];
  if (!uuid(entrant.id) || entrant.usersList.length !== 1 || !uuid(user.id) || !user.gamerTag?.trim()) {
    throw new Error("Parry singles entrant has no usable source identity");
  }
  const links = (user.linkedAccountsList ?? []).filter(({ provider }) => provider === 2);
  if (links.length > 1) throw new Error("Parry entrant has conflicting Start.gg account links");
  const account = links[0];
  const startgg = account && positive(account.userId) && /^user\/[a-f0-9]{8}$/i.test(account.slug)
    ? { userId: String(account.userId), slug: account.slug } : null;
  return { id: entrant.id, eventId: eventEntrant.eventId, userId: user.id, tag: user.gamerTag,
    anonymous: user.isAnonymous === true, startgg };
}

function projectPage({ event, tournament, bracketProto, initialResultsPage }) {
  return {
    event: { id: event.id, tournamentId: event.tournamentId, name: event.name, slug: event.slug,
      startAt: seconds(event.startDate), game: event.game?.slug, state: event.state,
      locationType: event.locationType, entrantSize: event.entrantSize, entrantCount: event.entrantCount,
      phases: event.phasesList.map((phase) => ({ id: phase.id, name: phase.name, slug: phase.slug, state: phase.state,
        type: phase.bracketType, count: phase.numBrackets, brackets: phase.bracketsList.map(({ id, slug }) => ({ id, slug })) })) },
    tournament: { id: tournament.id, name: tournament.name, locationType: tournament.locationType, state: tournament.state,
      startAt: seconds(tournament.startDate), endAt: seconds(tournament.endDate) },
    bracket: bracketProto ? { id: bracketProto.id, name: bracketProto.name, slug: bracketProto.slug, state: bracketProto.state,
      seeds: bracketProto.seedsList.map((seed) => ({ id: seed.id, seed: seed.seed, entrant: identity(seed.eventEntrant) })),
      matches: bracketProto.matchesList.map((match) => ({ id: match.id, identifier: match.identifier, round: match.round,
        state: match.state, startedAt: seconds(match.startedAt), completedAt: seconds(match.endedAt),
        slots: match.slotsList.map(({ slot, seedId, placement, score, state }) => ({ slot, seedId, placement, score, state })) })) } : null,
    finalists: initialResultsPage?.items.map(({ placement }) => ({
      placement: placement.placement, entrant: identity(placement.eventEntrant),
    })).filter(({ placement }) => placement === 1 || placement === 2) ?? [],
  };
}

async function linkedProfiles(entrants, cacheDir) {
  const accounts = [...new Map(entrants.filter(({ startgg }) => startgg).map(({ startgg }) => [startgg.slug, startgg])).keys()].sort();
  const url = "https://www.start.gg/api/-/gql";
  const receipts = [];
  for (let offset = 0; offset < accounts.length; offset += 12) {
    const slugs = accounts.slice(offset, offset + 12);
    const query = `query PublicProfiles { ${slugs.map((slug, i) => `p${i}: user(slug: ${JSON.stringify(slug)}) { id slug player { id } }`).join(" ")} }`;
    receipts.push(await observation(cacheDir, { url, slugs, transport }, async () => {
      const response = await fetch(url, { method: "POST", signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json", "client-version": "20" },
        body: JSON.stringify({ operationName: "PublicProfiles", query }) });
      if (!response.ok) throw new Error(`Start.gg public profiles returned HTTP ${response.status}`);
      const { data, errors } = await response.json();
      if (errors?.length || !data || slugs.some((_, i) => !Object.hasOwn(data, `p${i}`))) {
        throw new Error("Incomplete Start.gg public profile response");
      }
      return slugs.map((slug, i) => {
        const profile = data[`p${i}`];
        if (!profile) return { slug, userId: null, playerId: null };
        if (profile.slug !== slug || !positive(profile.id)) throw new Error(`Start.gg profile identity mismatch for ${slug}`);
        return { slug, userId: String(profile.id), playerId: positive(profile.player?.id) ? String(profile.player.id) : null };
      });
    }));
  }
  const profiles = new Map(receipts.flatMap(({ data }) => data.map((profile) => [profile.slug, profile])));
  const playerId = (entrant) => {
    const profile = profiles.get(entrant.startgg?.slug);
    return profile?.userId === entrant.startgg?.userId ? profile?.playerId : null;
  };
  return { playerId, receipts };
}

export function parrySet(match, phaseGroup, entrantsBySeed) {
  const slots = [...match.slots].sort((a, b) => a.slot - b.slot);
  if (slots.length !== 2 || slots.some(({ slot, seedId }, i) => slot !== i || seedId && !entrantsBySeed.has(seedId))) {
    throw new Error(`Unresolved Parry match slots for ${match.id}`);
  }
  const winnerIndex = slots.findIndex((slot) => slot.placement === 0);
  const hasResult = winnerIndex >= 0 && slots[1 - winnerIndex].placement === 1;
  return { id: match.id, state: match.state === complete ? 3 : null, phaseGroup, round: match.round,
    identifier: match.identifier, startedAt: match.startedAt, completedAt: match.completedAt,
    winnerId: hasResult ? entrantsBySeed.get(slots[winnerIndex].seedId)?.id : null,
    isDQ: slots.some(({ state }) => state === 3),
    slots: slots.map(({ slot, seedId, state, score }) => ({ slotIndex: slot, seed: seedId ? { id: seedId } : null,
      entrant: state === 4 ? null : entrantsBySeed.get(seedId), standing: { stats: { score: { value: state === 2 ? score : null } } } })),
  };
}

export async function downloadParrySingles(source, cacheDir) {
  const receipts = [];
  const page = async (suffix) => {
    const url = source.url + suffix;
    const receipt = await observation(cacheDir, { url, transport }, async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok || new URL(response.url).origin !== "https://parry.gg") throw new Error(`Cannot read public bracket ${url}`);
      return projectPage(readPage(await response.text()));
    });
    receipts.push(receipt);
    const { event, tournament } = receipt.data;
    if (event.id !== source.eventId || event.tournamentId !== source.tournamentId || tournament.id !== source.tournamentId
      || event.slug !== "melee-singles" || event.game !== "super-smash-bros-melee" || event.entrantSize !== 1
      || event.locationType !== 1 || tournament.locationType !== 1 || event.state !== complete || tournament.state !== complete) {
      throw new Error(`Expected completed offline Parry Melee singles at ${url}`);
    }
    return receipt.data;
  };
  const { event, tournament } = await page("");
  const finalists = (await page("/_standings")).finalists;
  const entrants = new Map();
  const sets = [], seeds = [], phaseGroups = [];
  const phases = [];
  for (const [index, phase] of event.phases.entries()) {
    if (!uuid(phase.id) || !slug(phase.slug) || phase.state !== complete || phase.count !== phase.brackets.length || phase.type !== 2) {
      throw new Error("Parry event has an incomplete or unexpected bracket phase");
    }
    const definition = { id: phase.id, name: phase.name, phaseOrder: index + 1, bracketType: "DOUBLE_ELIMINATION", state: "COMPLETED" };
    phases.push(definition);
    for (const expected of phase.brackets) {
      if (!uuid(expected.id) || !slug(expected.slug)) throw new Error("Invalid Parry bracket reference");
      const { bracket, event: observed } = await page(`/${phase.slug}/${expected.slug}`);
      if (bracket?.id !== expected.id || bracket.slug !== expected.slug || bracket.state !== complete
        || JSON.stringify(observed.phases) !== JSON.stringify(event.phases)) throw new Error("Parry bracket inventory changed during import");
      const phaseGroup = { id: bracket.id, displayIdentifier: bracket.name, phase: definition };
      phaseGroups.push(phaseGroup);
      const entrantsBySeed = new Map();
      for (const seed of bracket.seeds) {
        if (!uuid(seed.id) || entrantsBySeed.has(seed.id)) throw new Error("Invalid or duplicate Parry bracket seed ID");
        const entrant = seed.entrant;
        entrantsBySeed.set(seed.id, entrant ? { id: entrant.id } : null);
        if (!entrant) continue;
        const previous = entrants.get(entrant.id);
        if (entrant.eventId !== event.id || previous && JSON.stringify(previous) !== JSON.stringify(entrant)) {
          throw new Error("Parry entrant identity conflicts across bracket pages");
        }
        entrants.set(entrant.id, entrant);
        seeds.push({ id: seed.id, seedNum: seed.seed, entrant: { id: entrant.id }, phase: definition, phaseGroup });
      }
      for (const match of bracket.matches) sets.push(parrySet(match, phaseGroup, entrantsBySeed));
    }
  }
  if (entrants.size !== event.entrantCount || new Set(sets.map(({ id }) => id)).size !== sets.length
    || sets.some(({ id }) => !uuid(id)) || new Set(phaseGroups.map(({ id }) => id)).size !== phaseGroups.length) {
    throw new Error("Parry source collections do not reconcile with the event inventory");
  }
  const links = await linkedProfiles([...entrants.values()], cacheDir);
  const linked = [...entrants.values()].map(links.playerId).filter(Boolean);
  if (new Set(linked).size !== linked.length) throw new Error("Parry singles entrants share a linked Start.gg player");
  receipts.push(...links.receipts);
  const standings = finalists.map(({ placement, entrant }) => {
    const seeded = entrants.get(entrant?.id);
    if (!seeded || seeded.userId !== entrant.userId) throw new Error("Parry finalist conflicts with the bracket");
    return { placement, entrant: { id: entrant.id } };
  });
  const audit = { eventId: event.id, transport, phaseGroups: phaseGroups.length, entrants: entrants.size,
    sets: sets.length, linkedPlayers: linked.length, standings: standings.length, collectionsReconciled: true };
  return { schemaVersion: 1,
    event: { id: event.id, slug: source.url, name: event.name, startAt: event.startAt, state: "COMPLETED",
      isOnline: false, entrantSizeMin: 1, numEntrants: entrants.size, videogame: { id: 1 }, phases, tournament },
    major: { name: source.name, year: 2026, historicalOutcome: { winner: source.winner, runnerUp: source.runnerUp } },
    entrants: [...entrants.values()].map((row) => ({ id: row.id, name: row.tag, participants: [{
      id: row.userId, gamerTag: row.tag, player: row.anonymous ? null : { id: row.userId }, startggPlayerId: links.playerId(row),
    }] })),
    sets, seeds, standings, phaseGroups,
    provenance: { source: "parry.gg", transport, fetchedAt: receipts.map(({ fetchedAt }) => fetchedAt).sort().at(-1),
      requests: receipts.map(({ request, fetchedAt, responseHash }) => ({ requestHash: digest(JSON.stringify(request)), url: request.url, fetchedAt, responseHash })),
      publicSourceAudit: audit },
  };
}
