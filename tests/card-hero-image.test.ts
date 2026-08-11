import assert from "node:assert/strict";
import test from "node:test";

import {
  CARD_HERO_CSS_WIDTH,
  CARD_HERO_QUALITY,
  CARD_HERO_WARM_WIDTHS,
  normalizeCardHeroWarmWidth,
} from "../src/lib/card-hero-image.ts";

test("card hero warmer uses the 230px quality-60 delivery contract", () => {
  assert.equal(CARD_HERO_CSS_WIDTH, 230);
  assert.equal(CARD_HERO_QUALITY, 60);
  assert.deepEqual(CARD_HERO_WARM_WIDTHS, [256, 384, 576, 640, 750]);
});

test("legacy cron widths normalize to current card hero rungs", () => {
  assert.equal(normalizeCardHeroWarmWidth(828), 640);
  assert.equal(normalizeCardHeroWarmWidth(1080), 750);
  assert.equal(normalizeCardHeroWarmWidth(576), 576);
  assert.equal(normalizeCardHeroWarmWidth(999), null);
});
