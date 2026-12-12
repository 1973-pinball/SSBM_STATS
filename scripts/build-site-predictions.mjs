#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fitBasicModels, initialSeedIndex } from "./lib/forecast/baselines.mjs";
import {
  BLITZ_BOX_2026_PHASED_ROUTING,
  BLITZ_BOX_2026_TOP16_TOP8_ROUTING,
  PLATFIGHT_2026_TOP16_TOP8_ROUTING,
  projectSeededBracket,
  RIPTIDE_TOP16_TOP8_ROUTING,
} from "./lib/forecast/bracket-projection.mjs";
import { normalizeComparisonTag } from "./lib/forecast/dataset.mjs";
import { fitDynamicBradleyTerryModel } from "./lib/forecast/dynamic-bradley-terry.mjs";
import { eventTimeBounds } from "./lib/forecast/evaluation.mjs";
import { fitGlicko2Model } from "./lib/forecast/glicko2.mjs";
import { fitRegularizedBradleyTerryModel } from "./lib/forecast/regularized-bradley-terry.mjs";
import { selectRootFullFieldSeedPhase } from "./lib/forecast/upcoming-report.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FORECAST_ROOT = path.join(ROOT, ".forecast");
const OUTPUT = path.join(ROOT, "src/lib/tournamentPredictionData.ts");
const ASSUMED_ROUTING = {
  ...RIPTIDE_TOP16_TOP8_ROUTING,
  id: "assumed-top16-top8-v1",
  label: "Assumed Top-16 routing",
};
const MODEL_ORDER = [
  "regularized-bt-recent-form",
  "higher-seed",
  "glicko2",
  "recency-elo",
  "dynamic-bradley-terry",
  "neutral",
];
const MODEL_COPY = {
  "regularized-bt-recent-form": {
    shortName: "Regularized BT + seed + form",
    explanation: "Uses categorical player IDs, initial seeds, and pre-event recent form. Historical seed value is shown only in the separate seed sensitivity; character is not included and optimizer reliability still needs work.",
    recommended: true,
  },
  "higher-seed": {
    shortName: "Higher seed",
    explanation: "Always favors the better initial seed at one training-calibrated rate. It ignores player history, recent form, and character.",
    recommended: false,
  },
  glicko2: {
    shortName: "Glicko-2",
    explanation: "Rates players with both estimated strength and rating uncertainty, updating once per event. Unseen players begin at the shared default.",
    recommended: false,
  },
  "recency-elo": {
    shortName: "Recency Elo",
    explanation: "Builds player ratings from prior sets, downweights older events, and updates every event as one batch.",
    recommended: false,
  },
  "dynamic-bradley-terry": {
    shortName: "Dynamic Bradley–Terry",
    explanation: "Fits player strength jointly within each event, then decays and shrinks that strength between events. It does not use seed.",
    recommended: false,
  },
  neutral: {
    shortName: "Neutral 50/50",
    explanation: "Gives both players 50%. Better seed is used only as a display tie-break so the path can continue; that is not model evidence.",
    recommended: false,
  },
};

const digest = (value) => createHash("sha256").update(value).digest("hex");
const round = (value) => Number(value.toFixed(6));

async function verifiedJson(file, expectedHash, label) {
  const body = await readFile(file, "utf8");
  if (expectedHash && digest(body) !== expectedHash) throw new Error(`${label} hash mismatch`);
  return JSON.parse(body);
}

function safeArtifactPath(relative, pattern, label, forecastRoot) {
  if (typeof relative !== "string" || !pattern.test(relative)) throw new Error(`Invalid ${label} path`);
  return path.join(forecastRoot, relative);
}

export function validateEvaluationRun({ manifest, comparison, predictions, datasetSha256 }) {
  if (!/^[a-f0-9]{64}$/.test(manifest.runHash)
      || manifest.report !== `reports/${manifest.runHash}/comparison.json`
      || manifest.predictions !== `reports/${manifest.runHash}/predictions.json`
      || manifest.sourceDatasetSha256 !== datasetSha256
      || comparison.sourceDatasetSha256 !== datasetSha256
      || digest(JSON.stringify({ report: comparison, predictions })) !== manifest.runHash) {
    throw new Error("Evaluation report, predictions, or dataset failed run-hash verification");
  }
}

async function readEvaluation(forecastRoot, manifest, datasetSha256) {
  const comparison = await verifiedJson(safeArtifactPath(manifest.report,
    /^reports\/[a-f0-9]{64}\/comparison\.json$/, "evaluation report", forecastRoot), null, "evaluation report");
  const predictions = await verifiedJson(safeArtifactPath(manifest.predictions,
    /^reports\/[a-f0-9]{64}\/predictions\.json$/, "evaluation predictions", forecastRoot), null, "evaluation predictions");
  validateEvaluationRun({ manifest, comparison, predictions, datasetSha256 });
  return comparison;
}

function parseArgs(argv) {
  const options = { root: FORECAST_ROOT, output: OUTPUT };
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!["--root", "--output", "--bundle", "--event", "--manifest"].includes(key)) throw new Error(`Unknown option ${key}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${key} needs a value`);
    options[key.slice(2)] = key === "--event" ? value : path.resolve(value);
  }
  if (options.bundle && options.manifest) throw new Error("Choose --bundle or --manifest, not both");
  return options;
}

/** Read the generated JSON literal without evaluating the TypeScript module. */
export function readGeneratedCatalog(source) {
  const marker = "export const TOURNAMENT_PREDICTIONS =";
  const declaration = source.indexOf(marker);
  const start = declaration < 0 ? -1 : source.indexOf("{", declaration + marker.length);
  if (start < 0) throw new Error("Generated prediction catalog is missing its JSON object");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) {
      const catalog = JSON.parse(source.slice(start, index + 1));
      if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.tournaments)) {
        throw new Error("Unsupported existing prediction catalog");
      }
      return catalog;
    }
  }
  throw new Error("Generated prediction catalog JSON object is unterminated");
}

export function prependTournament(existing, tournament, { keepEarlierSnapshots = false } = {}) {
  const otherTournaments = existing.tournaments.filter((item) => item.id !== tournament.id);
  const snapshots = keepEarlierSnapshots
    ? existing.tournaments.filter((item) => item.id === tournament.id
      && item.snapshot.fetchedAt !== tournament.snapshot.fetchedAt)
    : [];
  const revisions = [tournament, ...snapshots]
    .sort((a, b) => Date.parse(b.snapshot.fetchedAt) - Date.parse(a.snapshot.fetchedAt));
  return {
    schemaVersion: 1,
    generatedAt: revisions[0].snapshot.fetchedAt,
    tournaments: [...revisions, ...otherTournaments],
  };
}

export function selectTrainingCorpus(dataset, bundle) {
  return selectTrainingCorpusForTarget(dataset, {
    fetchedAt: bundle.provenance?.fetchedAt,
    eventStart: bundle.event?.startAt,
    targetEventIds: [`startgg:event:${bundle.event?.id}`],
  });
}

export function selectTrainingCorpusForTarget(dataset, { fetchedAt, eventStart, targetEventIds = [] }) {
  const fetchedAtSeconds = typeof fetchedAt === "number" ? fetchedAt : Date.parse(fetchedAt) / 1000;
  const eventStartSeconds = typeof eventStart === "number" ? eventStart : Date.parse(eventStart) / 1000;
  const excludedEventIds = new Set(targetEventIds);
  if (!Number.isFinite(fetchedAtSeconds)) throw new Error("Upcoming source snapshot needs a valid timestamp");
  if (!Number.isFinite(eventStartSeconds) || eventStartSeconds <= 0) throw new Error("Upcoming event needs a valid start time");
  const cutoff = Math.min(fetchedAtSeconds, eventStartSeconds);
  const events = dataset.events.filter((event) => !excludedEventIds.has(event.id) && event.eligible === true
    && eventTimeBounds(event).trainingEnd != null && eventTimeBounds(event).trainingEnd < cutoff);
  const eventIds = new Set(events.map((event) => event.id));
  const sets = dataset.sets.filter((set) => set.eligible === true && eventIds.has(set.eventId));
  if (!events.length || !sets.length) throw new Error("No historical training corpus exists before the snapshot and event start");
  return { events, sets, cutoff };
}

export function siteRoutingForEvent(eventId, routingId) {
  if (eventId === "parrygg:event:blitz-box-01a1c611:melee-singles") {
    if (routingId === BLITZ_BOX_2026_PHASED_ROUTING.id) {
      return {
        routing: BLITZ_BOX_2026_PHASED_ROUTING,
        label: "Top-16 seed survival scenario",
        routingEvidence: "published",
        explanation: "The top 16 seeds are assumed to reach the Top 32 on winners side. Losers of the opening Top 32 winners sets are assumed to beat their unmodeled lower-bracket opponents. All displayed sets follow Parry’s published Top 32 and Top 8 paths.",
      };
    }
    return {
      routing: BLITZ_BOX_2026_TOP16_TOP8_ROUTING,
      label: "Published Top-16 seed projection",
      routingEvidence: "published",
      explanation: "Current seeds 1–16 are assumed to survive the earlier rounds and occupy their projected Top-16 slots; model favorites then advance through Blitz Box's published Parry double-elimination routing.",
    };
  }
  if (eventId === "startgg:event:1661592") {
    return {
      routing: PLATFIGHT_2026_TOP16_TOP8_ROUTING,
      label: "Top-16 survival scenario",
      routingEvidence: "published",
      explanation: "Root seeds 1–16 are assumed to reach their projected Top 24 slots, and seeds 9–16 are assumed to win the first lower round. Model favorites then advance through Platfight's published Top 24 and Top 8 routing. Seeds 17–24 and earlier pool upsets are outside this conditional scenario.",
    };
  }
  if (eventId === "startgg:event:1503439") {
    return {
      routing: RIPTIDE_TOP16_TOP8_ROUTING,
      label: "Top-16 seed projection",
      routingEvidence: "published",
      explanation: "Current root seeds 1–16 are assumed to survive pools and occupy the matching Top-16 phase positions; model favorites then advance through the published Top-16 and Top-8 routing.",
    };
  }
  return {
    routing: ASSUMED_ROUTING,
    label: ASSUMED_ROUTING.label,
    routingEvidence: "assumed-template",
    explanation: "Current root seeds 1–16 are assumed to survive pools, with seeds 1–8 on the upper side and 9–16 on the lower side. Model favorites advance through an illustrative Top-16 and Top-8 template; this tournament's actual later-round routing has not been verified.",
  };
}

export function validatePublishedSeedMapping(bundle, rootPhase) {
  if (String(bundle.event.id) !== "1661592") return;
  const projected = bundle.seeds.filter((seed) => String(seed.phase?.id) === "2402255"
    && seed.seedNum >= 1 && seed.seedNum <= 16);
  const rootBySeed = new Map(rootPhase.seeds.map((seed) => [seed.seedNum, String(seed.entrantId)]));
  if (projected.length !== 16 || new Set(projected.map((seed) => seed.seedNum)).size !== 16
      || projected.some((seed) => String(seed.projectedEntrantId) !== rootBySeed.get(seed.seedNum))) {
    throw new Error("Platfight's root-to-Top-24 seed mapping changed or is unavailable; review the published routing before generating predictions");
  }
}

async function saveModelSnapshot({ model, forecastRoot, datasetSha256, cutoff, eventId, sourceSha256 }) {
  if (!model?.snapshot) return null;
  const artifact = {
    schemaVersion: 1,
    modelId: model.id,
    sourceDatasetSha256: datasetSha256,
    forecastEventId: eventId,
    sourceSnapshotSha256: sourceSha256,
    cutoff: new Date(cutoff * 1000).toISOString(),
    reuse: "Restores the fitted parameters and recent-form state at this cutoff. Refit when incorporating newer results or advancing recent form.",
    snapshot: model.snapshot,
  };
  const body = `${JSON.stringify(artifact, null, 2)}\n`;
  const sha256 = digest(body);
  const relativePath = `models/${sha256}.json`;
  const modelPath = path.join(forecastRoot, relativePath);
  await mkdir(path.dirname(modelPath), { recursive: true });
  await writeFile(modelPath, body, "utf8");
  const manifest = {
    schemaVersion: 1,
    modelId: artifact.modelId,
    model: relativePath,
    sha256,
    sourceDatasetSha256: datasetSha256,
    forecastEventId: eventId,
    cutoff: artifact.cutoff,
  };
  await writeFile(path.join(forecastRoot, "latest-model.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

function currentPlayers(bundle, rootPhase) {
  const entrants = new Map(bundle.entrants.map((entrant) => [String(entrant.id), entrant]));
  return rootPhase.seeds.filter((seed) => seed.seedNum <= 16).map((seed) => {
    const entrant = entrants.get(seed.entrantId);
    const participants = Array.isArray(entrant?.participants) ? entrant.participants : [];
    const participant = participants[0];
    if (participants.length !== 1 || !participant?.gamerTag || !participant.player?.id) {
      throw new Error(`Top-16 seed ${seed.seedNum} has no unique public player identity`);
    }
    return {
      id: `startgg:player:${participant.player.id}`,
      name: participant.gamerTag,
      seed: seed.seedNum,
      entrantId: `startgg:entrant:${seed.entrantId}`,
    };
  }).sort((a, b) => a.seed - b.seed);
}

function stableSourceSlug(value) {
  return String(value).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
}

export function currentPlayersFromManifest(dataset, manifest) {
  if (manifest?.schemaVersion !== 1 || typeof manifest.id !== "string" || !manifest.id.startsWith("parrygg:event:")
      || !Array.isArray(manifest.players) || manifest.players.length !== 16) {
    throw new Error("A Parry prediction manifest needs an ID and exactly 16 players");
  }
  const seedSet = new Set(manifest.players.map((player) => player.seed));
  if (seedSet.size !== 16 || [...seedSet].some((seed) => !Number.isInteger(seed) || seed < 1 || seed > 16)) {
    throw new Error("Parry prediction players need unique seeds 1 through 16");
  }
  const aliasesByTag = new Map();
  for (const alias of dataset.aliases ?? []) {
    const tag = normalizeComparisonTag(alias.tag);
    if (!aliasesByTag.has(tag)) aliasesByTag.set(tag, new Map());
    const players = aliasesByTag.get(tag);
    const count = Array.isArray(alias.eventIds) ? alias.eventIds.length : 0;
    players.set(alias.playerId, Math.max(players.get(alias.playerId) ?? 0, count));
  }
  return [...manifest.players].sort((a, b) => a.seed - b.seed).map((player) => {
    if (typeof player.name !== "string" || !player.name.trim()) throw new Error(`Seed ${player.seed} needs a display name`);
    const requestedId = player.sourcePlayerId ? `startgg:player:${player.sourcePlayerId}` : null;
    const matches = [...(aliasesByTag.get(normalizeComparisonTag(player.historicalTag ?? player.name)) ?? new Map())]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
    let id = requestedId;
    if (requestedId && !matches.some(([candidate]) => candidate === requestedId)) {
      throw new Error(`Seed ${player.seed} (${player.name}) does not match historical player ${requestedId}`);
    }
    if (!id && matches.length === 1) id = matches[0][0];
    if (!id && matches.length > 1 && matches[0][1] > matches[1][1]) id = matches[0][0];
    if (!id && matches.length > 1) {
      throw new Error(`Seed ${player.seed} (${player.name}) matches multiple historical player IDs; set sourcePlayerId`);
    }
    id ??= `parrygg:player:${stableSourceSlug(player.name)}`;
    return {
      id,
      name: player.name.trim(),
      seed: player.seed,
      entrantId: `parrygg:entrant:${stableSourceSlug(manifest.id)}:${player.seed}`,
    };
  });
}

function missingRootPools(bundle, rootPhase) {
  const groups = bundle.phaseGroups.filter((group) => String(group.phase?.id) === rootPhase.phaseId);
  const groupsWithSets = new Set(bundle.sets.map((set) => String(set.phaseGroup?.id)));
  const missingPoolNames = groups.filter((group) => !groupsWithSets.has(String(group.id)))
    .map((group) => String(group.displayIdentifier ?? group.id)).sort((a, b) => a.localeCompare(b, "en"));
  const referencedSeedIds = new Set(bundle.sets
    .filter((set) => String(set.phaseGroup?.phase?.id ?? set.phaseGroup?.phaseId ?? "") === rootPhase.phaseId
      || groups.some((group) => String(group.id) === String(set.phaseGroup?.id)))
    .flatMap((set) => set.slots ?? [])
    .filter((slot) => slot?.prereqType === "seed" && slot.prereqId != null)
    .map((slot) => String(slot.prereqId)));
  const missingEntrantCount = rootPhase.seeds.filter((seed) => !referencedSeedIds.has(seed.id)).length;
  return { missingPoolNames, missingEntrantCount };
}

function modelSuite({ events, sets, cutoff, seedIndex }) {
  return [
    ...fitBasicModels({ events, sets, cutoff, seedIndex }),
    fitGlicko2Model({ events, sets, cutoff }),
    fitDynamicBradleyTerryModel({ events, sets, cutoff }),
    fitRegularizedBradleyTerryModel({ events, sets, cutoff, seedIndex }),
  ];
}

function cleanProjection(model, projection, evaluation, eventId) {
  const copy = MODEL_COPY[model.id];
  const scores = evaluation.get(model.id);
  if (!copy || !scores) throw new Error(`No site metadata for model ${model.id}`);
  const playerId = (player) => player.id;
  return {
    id: model.id,
    name: model.name,
    ...copy,
    heldOut: {
      predictions: scores.n,
      events: scores.events,
      brier: round(scores.brier),
      logLoss: round(scores.logLoss),
    },
    ...(model.methodology.fit ? { fit: {
      converged: model.methodology.fit.converged,
      iterations: model.methodology.fit.iterations,
    } } : {}),
    championId: playerId(projection.champion),
    top8PlayerIds: projection.top8Qualifiers.map(({ player }) => playerId(player)),
    matches: projection.matches.map((match) => ({
      id: match.id,
      label: match.label,
      phase: match.phase,
      bracket: match.bracket,
      round: match.round,
      playerIds: match.entrants.map(playerId),
      probabilities: [round(match.probabilityA), round(1 - match.probabilityA)],
      predictedWinnerId: playerId(match.winner),
      decision: match.decision,
      isReset: match.isReset,
    })),
    placements: projection.predictedPlacements.map(({ placement, player }) => ({
      placement,
      playerId: playerId(player),
    })),
    eventId,
  };
}

async function main(options) {
  const latest = await verifiedJson(path.join(options.root, "latest.json"), null, "dataset manifest");
  const bracketManifest = options.bundle || options.manifest ? null
    : await verifiedJson(path.join(options.root, "latest-bracket-report.json"), null, "bracket manifest");
  const evaluationManifest = await verifiedJson(path.join(options.root, "latest-evaluation.json"), null, "evaluation manifest");
  const datasetPath = safeArtifactPath(latest.dataset, /^datasets\/[a-f0-9]{64}\/dataset\.json$/, "dataset", options.root);
  const dataset = await verifiedJson(datasetPath, latest.sha256, "historical dataset");
  if ((bracketManifest && bracketManifest.sourceDatasetSha256 !== latest.sha256)
      || evaluationManifest.sourceDatasetSha256 !== latest.sha256) {
    throw new Error("Bracket, evaluation, and historical dataset manifests do not share one dataset hash");
  }
  const comparison = await readEvaluation(options.root, evaluationManifest, latest.sha256);
  let target;
  if (options.manifest) {
    const manifestBody = await readFile(options.manifest, "utf8");
    const manifest = JSON.parse(manifestBody);
    if (typeof manifest.startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.startDate)
        || typeof manifest.startAt !== "string" || !Number.isFinite(Date.parse(manifest.startAt))
        || typeof manifest.sourceUrl !== "string" || !manifest.sourceUrl.startsWith("https://")
        || typeof manifest.snapshot?.fetchedAt !== "string" || !Number.isFinite(Date.parse(manifest.snapshot.fetchedAt))
        || !Number.isInteger(manifest.snapshot?.entrantCount) || manifest.snapshot.entrantCount < 16) {
      throw new Error("Parry prediction manifest has invalid event or snapshot metadata");
    }
    if (options.event && ![manifest.id, manifest.name].includes(options.event)) {
      throw new Error(`Requested event ${options.event} does not match source manifest ${manifest.id}`);
    }
    const scenario = siteRoutingForEvent(manifest.id, manifest.routingId);
    if (manifest.routingId !== scenario.routing.id) throw new Error("Parry prediction manifest routing has not been reviewed");
    if (manifest.expectedDatasetSha256 && manifest.expectedDatasetSha256 !== latest.sha256) {
      throw new Error("Parry prediction manifest requires the reviewed historical dataset");
    }
    const training = selectTrainingCorpusForTarget(dataset, {
      fetchedAt: manifest.snapshot.fetchedAt,
      eventStart: manifest.startAt,
      targetEventIds: [manifest.id],
    });
    target = {
      ...training,
      eventId: manifest.id,
      sourceSha256: digest(manifestBody),
      players: currentPlayersFromManifest(dataset, manifest),
      scenario,
      missing: { missingPoolNames: [], missingEntrantCount: 0 },
      metadata: {
        name: manifest.name,
        eventName: manifest.eventName,
        startDate: manifest.startDate,
        sourceUrl: manifest.sourceUrl,
        ...(manifest.sourceLabel ? { sourceLabel: manifest.sourceLabel } : {}),
        snapshot: { ...manifest.snapshot, fetchedAt: new Date(manifest.snapshot.fetchedAt).toISOString() },
      },
      sourceDescription: "published Parry bracket",
    };
  } else {
    const bundlePath = options.bundle ?? safeArtifactPath(`raw/${bracketManifest.sourceSha256}.json`,
      /^raw\/[a-f0-9]{64}\.json$/, "source bundle", options.root);
    const bundleBody = await readFile(bundlePath, "utf8");
    const sourceSha256 = digest(bundleBody);
    if (bracketManifest && sourceSha256 !== bracketManifest.sourceSha256) throw new Error("Upcoming source bundle hash mismatch");
    const bundle = JSON.parse(bundleBody);
    const eventId = `startgg:event:${bundle.event.id}`;
    if (options.event && ![String(bundle.event.id), eventId, bundle.event.slug].includes(options.event)) {
      throw new Error(`Requested event ${options.event} does not match source bundle ${eventId}`);
    }
    const training = selectTrainingCorpus(dataset, bundle);
    const rootPhase = selectRootFullFieldSeedPhase(bundle);
    validatePublishedSeedMapping(bundle, rootPhase);
    target = {
      ...training,
      eventId,
      sourceSha256,
      players: currentPlayers(bundle, rootPhase),
      scenario: siteRoutingForEvent(eventId),
      missing: missingRootPools(bundle, rootPhase),
      metadata: {
        name: bundle.event.tournament?.name ?? bundle.event.name,
        eventName: bundle.event.name,
        startDate: new Date(bundle.event.startAt * 1000).toISOString().slice(0, 10),
        sourceUrl: `https://www.start.gg/${bundle.event.slug}`,
        snapshot: {
          fetchedAt: new Date(bundle.provenance.fetchedAt).toISOString(),
          state: bundle.event.state,
          entrantCount: bundle.entrants.length,
        },
      },
      sourceDescription: "Start.gg bracket",
    };
  }
  const { eventId, sourceSha256, players, scenario, missing, metadata, sourceDescription,
    events, sets, cutoff } = target;
  const historicalSeeds = initialSeedIndex(dataset, { allowHistorical: true });
  const combinedSeedIndex = { ...historicalSeeds, seeds: new Map(historicalSeeds.seeds) };
  for (const player of players) combinedSeedIndex.seeds.set(player.entrantId, player.seed);
  const fittedModels = modelSuite({ events, sets, cutoff, seedIndex: combinedSeedIndex });
  const fittedById = new Map(fittedModels.map((model) => [model.id, model]));
  const evaluation = new Map(comparison.outOfSample.models.map((row) => [row.id, {
    ...row.scores,
    events: comparison.outOfSample.folds.length,
  }]));
  const projections = MODEL_ORDER.map((modelId) => {
    const model = fittedById.get(modelId);
    if (!model) throw new Error(`Fitted model suite is missing ${modelId}`);
    const projection = projectSeededBracket({
      players,
      routing: scenario.routing,
      predict(a, b, context) {
        return model.predict({
          id: `site:${model.id}:${context.matchId}`,
          eventId,
          entrantIds: [a.entrantId, b.entrantId],
          playerIds: [a.id, b.id],
        }).p;
      },
    });
    return cleanProjection(model, projection, evaluation, eventId);
  }).map(({ eventId: _eventId, ...projection }) => projection);
  const tournament = {
    id: eventId,
    ...metadata,
    sourceSha256,
    scenario: {
      kind: "seed-projected-top-16",
      label: scenario.label,
      routingEvidence: scenario.routingEvidence,
      explanation: scenario.explanation,
      ...missing,
    },
    training: {
      events: events.length,
      sets: sets.length,
      throughDate: new Date(Math.max(...events.map((event) => eventTimeBounds(event).trainingEnd)) * 1000).toISOString().slice(0, 10),
      datasetSha256: latest.sha256,
      evaluationRunHash: evaluationManifest.runHash,
    },
    defaultModelId: "regularized-bt-recent-form",
    players: players.map(({ entrantId: _entrantId, ...player }) => player),
    models: projections,
    caveats: [
      `Experimental seed projection, not a full-field simulation of the ${sourceDescription}.`,
      "Later opponents are inferred by advancing each model's local favorite; percentages are raw conditional set estimates, not title odds or confidence intervals.",
      `The source labels this event ${metadata.snapshot.state}; entrants or routing can change after the snapshot.`,
      `${events.length} prior events and ${sets.length} eligible sets supply the training data; historical seed availability is assumed.`,
      "Character is not a feature, and historical seed value is supported only by the separately labeled sensitivity.",
    ],
  };
  let existing = { schemaVersion: 1, tournaments: [] };
  try {
    existing = readGeneratedCatalog(await readFile(options.output, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const catalog = prependTournament(existing, tournament, {
    keepEarlierSnapshots: eventId === "parrygg:event:blitz-box-01a1c611:melee-singles",
  });
  const savedModel = await saveModelSnapshot({
    model: fittedById.get(tournament.defaultModelId),
    forecastRoot: options.root,
    datasetSha256: latest.sha256,
    cutoff,
    eventId,
    sourceSha256,
  });
  const body = "// Generated by scripts/build-site-predictions.mjs; do not edit by hand.\n"
    + "import type { TournamentPredictionCatalog } from \"./tournamentPredictionData.types\";\n\n"
    + `export const TOURNAMENT_PREDICTIONS = ${JSON.stringify(catalog, null, 2)} satisfies TournamentPredictionCatalog;\n`;
  await mkdir(path.dirname(options.output), { recursive: true });
  await writeFile(options.output, body, "utf8");
  console.log(JSON.stringify({ output: path.relative(ROOT, options.output), tournament: tournament.name,
    catalogTournaments: catalog.tournaments.length,
    routing: scenario.routing.id,
    savedModel: savedModel?.model ?? null,
    models: projections.length, matches: projections.reduce((sum, model) => sum + model.matches.length, 0),
    champion: players.find((player) => player.id === projections[0].championId)?.name,
    missingPools: missing.missingPoolNames, missingEntrants: missing.missingEntrantCount }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(parseArgs(process.argv.slice(2)));
}
