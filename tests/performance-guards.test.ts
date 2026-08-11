import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("inventory typeahead debounces and cancels stale requests", () => {
  const form = source("src/app/admin/inventory/new/NewInventoryForm.tsx");
  const route = source("src/app/api/admin/cards/search/route.ts");

  assert.match(form, /CARD_SEARCH_DEBOUNCE_MS\s*=\s*300/);
  assert.match(form, /new AbortController\(\)/);
  assert.match(form, /signal:\s*controller\.signal/);
  assert.match(route, /searchCardMatchAliases/);
  assert.doesNotMatch(route, /loadCardMatchAliases/);
});

test("centering history pages filtered sessions before signing image URLs", () => {
  const route = source("src/app/api/centering/history/route.ts");
  const historyClient = source("src/components/lens/PreGradeHistoryClient.tsx");

  assert.match(route, /\.createSignedUrls\(/);
  assert.doesNotMatch(route, /\.createSignedUrl\(/);
  assert.match(route, /MAX_SESSION_LIMIT\s*=\s*200/);
  assert.match(route, /get_admin_centering_history_sessions/);
  assert.match(route, /p_offset:\s*offset/);
  assert.match(historyClient, /handleLoadMore/);
  assert.match(historyClient, /result\.nextOffset/);
});

test("admin card search rejects punctuation-only terms without a PostgREST filter", () => {
  const route = source("src/app/api/admin/cards/search/route.ts");

  assert.match(route, /queryTerms\.length === 0 && marketAliasQuery\.length < 2/);
});

test("single-game performance profiles keep their matching API slug", () => {
  const harness = source("scripts/audit-public-performance.mjs");

  assert.match(harness, /GAME_QUERY_ARG \?\? known\?\.query \?\? GAME_QUERY/);
});

test("inventory hydration, totals, and page bounds stay exact", () => {
  const page = source("src/app/admin/inventory/page.tsx");
  const shell = source("src/app/admin/inventory/InventoryShell.tsx");
  const migration = source("supabase/migrations/20260811100000_admin_centering_indexes.sql");

  assert.match(page, /INVENTORY_PAGE_SIZE\s*=\s*100/);
  assert.match(page, /\.range\(pageOffset, pageOffset \+ INVENTORY_PAGE_SIZE - 1\)/);
  assert.match(page, /get_inventory_dashboard_summary/);
  assert.match(page, /initialPage > totalPages/);
  assert.match(page, /initialPageRequest\.invalid \? 1 : totalPages/);
  assert.match(page, /from \+ rows\.length >= fallback\.count/);
  assert.match(page, /Could not verify the complete inventory fallback row count/);
  assert.match(page, /\.from\("customer_order_items"\)/);
  assert.match(shell, /applyStatusQuantityDeltas\(statusQuantities, items, liveItems\)/);
  assert.match(shell, /Standalone Item/);
  assert.match(shell, /across this game/);
  assert.match(migration, /get_inventory_dashboard_summary/);
  assert.match(migration, /where inventory\.game_id = p_game_id/);
  assert.match(migration, /where game_id = p_game_id/);
});

test("public cache memory and diagnostic routes stay bounded", () => {
  const cache = source("src/lib/public-data-cache.ts");
  const middleware = source("src/middleware.ts");

  assert.match(cache, /MAX_IN_MEMORY_PUBLIC_CACHE_ENTRIES\s*=\s*256/);
  assert.match(cache, /while \(publicDataCache\.size >= MAX_IN_MEMORY_PUBLIC_CACHE_ENTRIES\)/);
  assert.match(middleware, /pathname\.startsWith\("\/dev"\)/);
  assert.doesNotMatch(middleware, /pathname === "\/admin\/inventory\/preview"\) return false/);
  assert.match(middleware, /Authentication is unavailable\./);
});
