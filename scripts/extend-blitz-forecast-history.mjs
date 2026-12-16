import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeComparisonTag, normalizeEvents } from "./lib/forecast/dataset.mjs";
import { eventTimeBounds } from "./lib/forecast/evaluation.mjs";
import { digest, readJson, researchRoot, writeJson, writeText } from "./lib/forecast/local.mjs";
import { downloadParrySingles } from "./lib/forecast/parry-public.mjs";
import { attachMajor, buildRegistry } from "./lib/forecast/registry.mjs";
import { createPublicStartggClient, downloadPublicEvent } from "./lib/forecast/startgg-public.mjs";

const readInput = (file) => readJson(fileURLToPath(new URL(file, import.meta.url)));
const unique = (values) => [...new Set(values)].sort();
const byId = (a, b) => {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
};

function combineIdentities(baseRows, newRows) {
  const rows = new Map(baseRows.map((row) => [row.id, row]));
  for (const row of newRows) {
    const previous = rows.get(row.id);
    if (!previous) {
      rows.set(row.id, row);
      continue;
    }
    const source = { ...previous.source, provenanceIds: unique([...previous.source.provenanceIds, ...row.source.provenanceIds]) };
    if (row.source.participantIds) {
      source.participantIds = unique([...previous.source.participantIds, ...row.source.participantIds]);
    }
    rows.set(row.id, { ...previous, source,
      eventIds: unique([...previous.eventIds, ...row.eventIds]),
      entrantIds: unique([...previous.entrantIds, ...row.entrantIds]) });
  }
  return [...rows.values()].sort(byId);
}

function combineHistory(base, added) {
  const dataset = { schemaVersion: 1 };
  for (const key of ["events", "entrants", "seeds", "sets", "standings", "provenance"]) {
    const existingIds = new Set(base[key].map((row) => row.id));
    if (added[key].some((row) => existingIds.has(row.id))) throw new Error(`Overlapping ${key} in 2026 data`);
    dataset[key] = [...base[key], ...added[key]];
  }
  dataset.players = combineIdentities(base.players, added.players);
  dataset.aliases = combineIdentities(base.aliases, added.aliases);
  return dataset;
}

function verifyFinalists(bundle) {
  const entrants = new Map(bundle.entrants.map((row) => [String(row.id), row]));
  for (const [index, expected] of [bundle.major.historicalOutcome.winner, bundle.major.historicalOutcome.runnerUp].entries()) {
    const standings = bundle.standings.filter((row) => row.placement === index + 1);
    const tag = entrants.get(String(standings[0]?.entrant.id))?.participants[0]?.gamerTag;
    if (standings.length !== 1 || !tag || normalizeComparisonTag(tag) !== normalizeComparisonTag(expected)) {
      throw new Error(`${bundle.major.name} placement ${index + 1} differs from ${expected}: ${tag ?? "missing"}`);
    }
  }
}

const [basePath, outputPath] = process.argv.slice(2);
if (!basePath || !outputPath || process.argv.length !== 4) {
  throw new Error("Usage: node scripts/extend-blitz-forecast-history.mjs BASE_FORECAST_ROOT OUTPUT_FORECAST_ROOT");
}
const output = await researchRoot(outputPath);
const baseRoot = await realpath(basePath);
if (output === baseRoot) throw new Error("Choose an output directory separate from the base forecast workspace");

const sources = await readInput("./data/forecast-2026-majors.json");
const { snapshot } = await readInput("./data/blitz-box-2026-12-12.json");
const cutoff = Date.parse(snapshot.fetchedAt) / 1000;
const baseManifest = await readJson(path.join(baseRoot, "latest.json"));
const baseFile = `datasets/${sources.baseDatasetSha256}/dataset.json`;
if (baseManifest.sha256 !== sources.baseDatasetSha256 || baseManifest.dataset !== baseFile) {
  throw new Error("Use the historical dataset from the Platfight forecast backup");
}
const baseBody = await readFile(path.join(baseRoot, baseFile), "utf8");
if (digest(baseBody) !== sources.baseDatasetSha256) throw new Error("Historical dataset checksum mismatch");
const base = JSON.parse(baseBody);

const registry = buildRegistry({ majors: sources.events.map((row) => ({ ...row, year: 2026 })) }, {
  schemaVersion: 1,
  mappings: sources.events.map(({ name, eventId, tournamentId, eventSlug }) => ({
    majorName: name, year: 2026, eventId, tournamentId, eventSlug, confidence: "verified",
    evidenceUrl: `https://www.start.gg/${eventSlug}/standings`,
    notes: "Completed offline Melee singles with event and tournament IDs checked against Start.gg.",
  })),
});
const cacheDir = path.join(output, "public-source-cache");
const client = createPublicStartggClient({ cacheDir });
const bundles = [];
for (const { name, eventId } of sources.events) {
  console.log(`Reading ${name} (${eventId})`);
  const bundle = attachMajor(await downloadPublicEvent(client, eventId, { includeExhibitions: false }), registry);
  verifyFinalists(bundle);
  bundles.push(bundle);
}
console.log(`Reading ${sources.parryEvent.name} (${sources.parryEvent.eventId})`);
const parry = await downloadParrySingles(sources.parryEvent, cacheDir);
verifyFinalists(parry);
bundles.push(parry);
const added = normalizeEvents(bundles);
const addedSets = added.sets.filter((set) => set.eligible);
const eventCounts = new Map();
for (const set of addedSets) {
  if (set.timestamps.completedAt >= cutoff) throw new Error(`Set ${set.id} was reported after the Blitz Box cutoff`);
  eventCounts.set(set.eventId, (eventCounts.get(set.eventId) ?? 0) + 1);
}
for (const event of added.events) {
  const end = eventTimeBounds(event).trainingEnd;
  if (!event.eligible || !end || end >= cutoff || !eventCounts.has(event.id)) {
    throw new Error(`${event.major.name} lacks eligible results before the Blitz Box cutoff`);
  }
  console.log(`${event.major.name}: ${eventCounts.get(event.id)} eligible sets`);
}
if (added.quality.eventConflicts.length || added.quality.entrantConflicts.length || added.quality.conflictingSets.length) {
  throw new Error("The added events contain conflicting source observations");
}

const dataset = combineHistory(base, added);
const body = JSON.stringify(dataset) + "\n";
const sha256 = digest(body);
const directory = `datasets/${sha256}`;
const manifest = { schemaVersion: 1, status: "blitz-box-extended-training", dataset: `${directory}/dataset.json`, sha256,
  baseDatasetSha256: sources.baseDatasetSha256, events: dataset.events.length,
  eligibleSets: dataset.sets.filter((set) => set.eligible).length, addedEvents: Object.fromEntries(eventCounts),
  addedSourceAudit: `${directory}/added-source-audit.json`, uploads: false };
await writeText(path.join(output, manifest.dataset), body);
await writeJson(path.join(output, manifest.addedSourceAudit), { quality: added.quality,
  events: bundles.map(({ provenance }) => provenance.publicSourceAudit) });
await writeJson(path.join(output, "latest.json"), manifest);
console.log(JSON.stringify(manifest, null, 2));
