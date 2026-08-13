import type { RarityCard, RarityData } from "./rarities-data";

export type RaritySort = "index" | "average" | "momentum" | "cards";
export type RarityTimeframe = "7d" | "30d";

function numeric(value: number | string | null | undefined) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function rarityChange(rarity: RarityData, timeframe: RarityTimeframe) {
  return timeframe === "7d" ? rarity.chg7d : rarity.chg30d;
}

export function cardChange(card: RarityCard, timeframe: RarityTimeframe) {
  return timeframe === "7d" ? card.chg7d : card.chg30d;
}

export function cardMarketValue(card: RarityCard) {
  const average = numeric(card.avg);
  return average > 0 ? average : numeric(card.tcg);
}

export function representativeRarityCard(rarity: RarityData) {
  const cards = Array.isArray(rarity.topCards) ? rarity.topCards : [];
  let representative: RarityCard | undefined;
  let representativeValue = -1;

  for (const card of cards) {
    const value = cardMarketValue(card);
    if (!representative || value > representativeValue) {
      representative = card;
      representativeValue = value;
    }
  }

  return representative;
}

export function sortRarities(
  rows: RarityData[],
  sort: RaritySort,
  timeframe: RarityTimeframe,
) {
  return [...rows].sort((left, right) => {
    let leftScore: number;
    let rightScore: number;

    switch (sort) {
      case "average":
        leftScore = numeric(left.avgCardPrice);
        rightScore = numeric(right.avgCardPrice);
        break;
      case "momentum":
        leftScore = rarityChange(left, timeframe) == null
          ? Number.NEGATIVE_INFINITY
          : numeric(rarityChange(left, timeframe));
        rightScore = rarityChange(right, timeframe) == null
          ? Number.NEGATIVE_INFINITY
          : numeric(rarityChange(right, timeframe));
        break;
      case "cards":
        leftScore = numeric(left.cardCount);
        rightScore = numeric(right.cardCount);
        break;
      case "index":
      default:
        leftScore = numeric(left.indexValue);
        rightScore = numeric(right.indexValue);
        break;
    }

    if (leftScore !== rightScore) return rightScore - leftScore;
    if (numeric(left.indexValue) !== numeric(right.indexValue)) {
      return numeric(right.indexValue) - numeric(left.indexValue);
    }
    return left.name.localeCompare(right.name);
  });
}
