import snapshotUrl from "../../data/liquipedia-history.json?url&no-inline";
import { isDatasetObject, publicDataset } from "../publicDataset";
import type { Major, PlayerMeta, RankingEdition, Source } from "./types";

export interface LiquipediaSnapshot {
  schemaVersion: 1;
  asOf: string | null;
  sources: Source[];
  majors: Major[];
  editions: RankingEdition[];
  players: Record<string, PlayerMeta>;
}

export const loadLiquipediaSnapshot = publicDataset(snapshotUrl, (value) => {
  if (!isDatasetObject(value) || value.schemaVersion !== 1 || (value.asOf !== null && typeof value.asOf !== "string")
    || !Array.isArray(value.majors) || !Array.isArray(value.editions) || !Array.isArray(value.sources)
    || !isDatasetObject(value.players)) return null;
  return value as unknown as LiquipediaSnapshot;
});
