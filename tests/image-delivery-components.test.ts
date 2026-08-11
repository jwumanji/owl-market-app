import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("brand lockups use responsive optimization instead of full-size raster delivery", () => {
  const logo = source("../src/components/brand/MoonMarketLogo.tsx");

  assert.match(logo, /moon-market-lockup-small-1200\.png/);
  assert.match(logo, /moon-market-lockup-subtitle-1600\.png/);
  assert.match(logo, /moon-market-lockup-subtitle-dark-1200\.png/);
  assert.doesNotMatch(logo, /\bunoptimized\b/);
  assert.doesNotMatch(logo, /\bsizes=/);
});

test("fixed-size set thumbnails do not emit responsive width lists", () => {
  const thumbnail = source("../src/app/sets/SetThumb.tsx");
  const sets = source("../src/app/sets/SetsClient.tsx");

  assert.doesNotMatch(thumbnail, /sizes=/);
  assert.match(thumbnail, /fetchPriority=\{priority \? "high" : undefined\}/);
  assert.equal((sets.match(/\n\s+priority\n/g) ?? []).length, 1);
});

test("below-fold market card art stays lazy and low priority", () => {
  const dashboard = source("../src/components/market/MarketDashboard.tsx");

  assert.doesNotMatch(dashboard, /eager=\{index < 2\}/);
  assert.doesNotMatch(dashboard, /loading=\{index < 2/);
  assert.doesNotMatch(dashboard, /fetchPriority=\{index < 2/);
});

test("large public indexes progressively render rows and compress card art", () => {
  const sets = source("../src/app/sets/SetsClient.tsx");
  const characters = source("../src/app/characters/CharactersClient.tsx");

  assert.match(sets, /SET_ROWS_PER_PAGE\s*=\s*40/);
  assert.match(sets, /sorted\.slice\(0, visibleSetCount\)/);
  assert.match(sets, /Load \{Math\.min\(/);
  assert.match(characters, /quality=\{60\}/);
});

test("published article images render through next/image", () => {
  const detail = source("../src/app/games/[game]/news/[slug]/page.tsx");
  const card = source("../src/components/articles/ArticleCard.tsx");

  assert.match(detail, /import Image from "next\/image"/);
  assert.match(detail, /<Image[\s\S]*?fetchPriority="high"/);
  assert.match(card, /import Image from "next\/image"/);
  assert.doesNotMatch(detail, /<img\b/);
  assert.doesNotMatch(card, /<img\b/);
});
