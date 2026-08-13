import assert from "node:assert/strict";
import test from "node:test";

import {
  categoryForSetType,
  categoryLabel,
  classifySetType,
} from "../src/app/sets/set-taxonomy.ts";

test("One Piece set codes resolve to one canonical release taxonomy", () => {
  assert.equal(classifySetType("OP09"), "op");
  assert.equal(classifySetType("EB03"), "eb");
  assert.equal(classifySetType("PRB02"), "prb");
  assert.equal(classifySetType("ST20"), "st");
  assert.equal(classifySetType("P"), "promo");
});

test("related release types roll up into stable category indexes", () => {
  assert.equal(categoryForSetType("op"), "booster");
  assert.equal(categoryForSetType("main"), "booster");
  assert.equal(categoryForSetType("eb"), "extra_premium");
  assert.equal(categoryForSetType("prb"), "extra_premium");
  assert.equal(categoryForSetType("anniversary"), "promo_products");
  assert.equal(categoryForSetType("judge"), "organized");
});

test("main-set games receive a useful category label", () => {
  assert.equal(categoryLabel("booster", [{ type: "main", code: "OGN" }]), "Main Sets");
  assert.equal(categoryLabel("booster", [{ type: "op", code: "OP01" }]), "Booster Sets");
});
