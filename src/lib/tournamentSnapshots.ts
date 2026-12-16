import forecastsUrl from "../data/tournament-predictions.json?url&no-inline";
import backtestUrl from "../data/tournament-backtest.json?url&no-inline";
import { isDatasetObject, publicDataset } from "./publicDataset";
import type { TournamentPredictionBacktestBundle } from "./tournamentPredictionBacktestData.types";
import type { TournamentPredictionCatalog } from "./tournamentPredictionData.types";

const loadForecasts = publicDataset(forecastsUrl, (value) => {
  if (!isDatasetObject(value) || value.schemaVersion !== 1 || typeof value.generatedAt !== "string"
    || !Array.isArray(value.tournaments) || !value.tournaments.length
    || !value.tournaments.every((item) => isDatasetObject(item) && typeof item.id === "string"
      && isDatasetObject(item.snapshot) && Array.isArray(item.players) && Array.isArray(item.models) && item.models.length)) return null;
  return value as unknown as TournamentPredictionCatalog;
});

const loadBacktest = publicDataset(backtestUrl, (value) => {
  if (!isDatasetObject(value) || value.schemaVersion !== 1 || value.kind !== "tournament-prediction-public-backtest-v1"
    || !isDatasetObject(value.coverage) || typeof value.coverage.events !== "number" || typeof value.coverage.sets !== "number"
    || !Array.isArray(value.modes) || !value.modes.length
    || !value.modes.every((item) => isDatasetObject(item) && Array.isArray(item.models) && item.models.length)) return null;
  return value as unknown as TournamentPredictionBacktestBundle;
});

export async function loadTournamentSnapshots() {
  const [forecasts, backtest] = await Promise.all([loadForecasts(), loadBacktest()]);
  return { tournaments: forecasts.tournaments, backtest };
}
