// Read and write the generated Liquipedia snapshot shared by the app and CLI.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_PATH = resolve(ROOT, "src/data/liquipedia-history.json");

/**
 * Parse the generated file. A failed match throws rather than returning an
 * empty dataset — silently "recovering" from an unreadable file would let a
 * merge repopulate it from scratch and quietly drop everything it couldn't
 * re-derive.
 */
export function readDataset(path = DATA_PATH) {
  const snapshot = JSON.parse(readFileSync(path, "utf8"));
  if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.sources) || !Array.isArray(snapshot.majors)
    || !Array.isArray(snapshot.editions) || !snapshot.players || typeof snapshot.players !== "object"
    || Array.isArray(snapshot.players) || (snapshot.asOf !== null && typeof snapshot.asOf !== "string")) {
    throw new Error(`Unsupported Liquipedia snapshot: ${path}`);
  }
  const { sources, majors, editions, players, asOf } = snapshot;
  return { sources, majors, editions, players, asOf };
}

export function writeDataset({ sources, majors, editions, players }, asOf, path = DATA_PATH) {
  writeFileSync(path, `${JSON.stringify({ schemaVersion: 1, sources, majors, editions, players, asOf }, null, 2)}\n`);
}

export const SOURCES = [
  { label: "Liquipedia — Melee Major Tournaments", url: "https://liquipedia.net/smash/Major_Tournaments/Melee" },
  { label: "Liquipedia — SSBMRank (all editions)", url: "https://liquipedia.net/smash/SSBMRank" },
  { label: "Liquipedia — player pages (career winnings)", url: "https://liquipedia.net/smash/Portal:Players" },
];

export const today = () => new Date().toISOString().slice(0, 10);
