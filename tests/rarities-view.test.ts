import assert from "node:assert/strict";
import test from "node:test";

// @ts-ignore -- Node's native TypeScript test runner requires the explicit extension.
import {
  cardMarketValue,
  representativeRarityCard,
  sortRarities,
} from "../src/app/rarities/rarities-view.ts";
// @ts-ignore -- Node's native TypeScript test runner requires the explicit extension.
import type { RarityData } from "../src/app/rarities/rarities-data.ts";

function rarity(
  code: string,
  indexValue: number,
  average: number,
  cardCount: number,
  chg7d: number | null,
  chg30d: number | null,
): RarityData {
  return {
    slug: code.toLowerCase(),
    name: `${code} rarity`,
    code,
    subtitle: `${code} cards`,
    color: "#000",
    colorD: "transparent",
    colorBd: "transparent",
    indexValue,
    cardCount,
    avgCardPrice: average,
    chg7d,
    chg30d,
    up: (chg7d ?? 0) >= 0,
    topCards: [],
  };
}

test("rarity index keeps every live category and ranks by total value by default", () => {
  const rows = [
    rarity("C", 100, 1, 900, 1, 2),
    rarity("UC", 200, 2, 700, 2, 3),
    rarity("MR", 1_000, 500, 20, -1, 5),
  ];

  const ranked = sortRarities(rows, "index", "30d");

  assert.deepEqual(ranked.map((row) => row.code), ["MR", "UC", "C"]);
  assert.deepEqual(rows.map((row) => row.code), ["C", "UC", "MR"]);
});

test("rarity sorting uses the selected momentum window and places missing data last", () => {
  const rows = [
    rarity("MR", 1_000, 500, 20, -4, 20),
    rarity("SP", 900, 300, 40, 8, 4),
    rarity("AA", 800, 100, 100, null, null),
  ];

  assert.deepEqual(sortRarities(rows, "momentum", "7d").map((row) => row.code), ["SP", "MR", "AA"]);
  assert.deepEqual(sortRarities(rows, "momentum", "30d").map((row) => row.code), ["MR", "SP", "AA"]);
});

test("rarity representative uses the highest effective market value", () => {
  const row = rarity("SP", 1_000, 100, 3, 1, 2);
  row.topCards = [
    { name: "TCG fallback", set: "OP01", rarity: "SP", tcg: 300, avg: 0, chg1d: 0, chg7d: 0, chg30d: 0, spark: [] },
    { name: "Average leader", set: "OP02", rarity: "SP", tcg: 250, avg: 400, chg1d: 0, chg7d: 0, chg30d: 0, spark: [] },
  ];

  assert.equal(cardMarketValue(row.topCards[0]), 300);
  assert.equal(representativeRarityCard(row)?.name, "Average leader");
});
