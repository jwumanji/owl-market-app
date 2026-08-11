import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isMissingPostgrestRpcError } from "../src/lib/supabase-rpc-errors.ts";

function source(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function section(contents: string, start: string, end: string) {
  const startIndex = contents.indexOf(start);
  const endIndex = contents.indexOf(end, startIndex + start.length);
  assert.ok(startIndex >= 0, `Missing section start: ${start}`);
  assert.ok(endIndex > startIndex, `Missing section end: ${end}`);
  return contents.slice(startIndex, endIndex);
}

test("missing PostgREST RPC schema-cache errors enable only the named fallback", () => {
  const onePieceError = {
    message: "Could not find the function public.get_public_one_piece_set_summaries(p_game_id) in the schema cache",
  };
  const lorcanaError = {
    message: "Could not find the function public.get_public_lorcana_franchise_summaries(p_game_id) in the schema cache",
  };

  assert.equal(
    isMissingPostgrestRpcError(onePieceError, "get_public_one_piece_set_summaries"),
    true
  );
  assert.equal(
    isMissingPostgrestRpcError(lorcanaError, "get_public_lorcana_franchise_summaries"),
    true
  );
  assert.equal(
    isMissingPostgrestRpcError(onePieceError, "get_public_lorcana_franchise_summaries"),
    false
  );
  assert.equal(
    isMissingPostgrestRpcError(
      { code: "PGRST202", message: onePieceError.message },
      "get_public_lorcana_franchise_summaries"
    ),
    false
  );
  assert.equal(
    isMissingPostgrestRpcError(
      { code: "42501", message: "permission denied for function get_public_one_piece_set_summaries" },
      "get_public_one_piece_set_summaries"
    ),
    false
  );
});

test("One Piece set index uses a bounded aggregation RPC", () => {
  const loader = source("src/app/sets/load-sets.ts");
  const onePieceIndex = section(loader, "async function loadSetsUncached", "export async function loadSets");
  const migration = source(
    "supabase/migrations/20260811123000_public_one_piece_set_summaries.sql"
  );

  assert.match(onePieceIndex, /rpc\("get_public_one_piece_set_summaries"/);
  assert.match(onePieceIndex, /isMissingPostgrestRpcError/);
  assert.match(onePieceIndex, /loadOnePieceSetSummariesFallback/);
  assert.doesNotMatch(onePieceIndex, /const allCards/);
  assert.doesNotMatch(onePieceIndex, /\.range\(from, from \+ pageSize - 1\)/);
  assert.match(migration, /returns table \(/);
  assert.match(migration, /join public\.sets\s+on sets\.id = cards\.set_id/);
  assert.match(migration, /where cards\.region = 'en'/);
  assert.match(migration, /where ranked_top_cards\.value_rank <= 5/);
  assert.match(migration, /grant execute[\s\S]*to service_role/);
});

test("rarity loader is summary-table only for every public game", () => {
  const loader = source("src/app/rarities/load-rarities.ts");

  assert.match(loader, /loadPublicRaritySummaryRows/);
  assert.match(loader, /api-rarities-v8-summary/);
  assert.doesNotMatch(loader, /loadOnePieceRarityIndex/);
  assert.doesNotMatch(loader, /loadCatalogOnlyRarities/);
  assert.doesNotMatch(loader, /fetchPaged/);
});

test("Riftbound champion page fetches only champion-linked card classes", () => {
  const page = source("src/app/games/[game]/champions/page.tsx");

  assert.doesNotMatch(page, /force-dynamic/);
  assert.match(page, /supertype:game_payload->card->>supertype/);
  assert.match(page, /price_stats!price_stats_card_game_fk/);
  assert.match(page, /if \(card\.supertype !== "Champion"\) continue/);
  assert.match(
    page,
    /game_payload->card->>supertype\.eq\.Champion,game_payload->card->>supertype\.eq\.Signature/
  );
  assert.doesNotMatch(page, /\.from\("price_stats"\)/);
  assert.doesNotMatch(page, /\.from\("card_external_ids"\)/);
});

test("Markets reads only five lightweight character summaries", () => {
  const page = source("src/app/markets/MarketsPageContent.tsx");
  const summaries = source("src/lib/public-page-summaries.ts");

  assert.match(page, /loadPublicCharacterMarketSummaryRows\(supabase, game\.id, 5\)/);
  assert.doesNotMatch(page, /loadCachedCharacterIndex/);
  assert.match(summaries, /representative_card:top_cards->0/);
  assert.match(summaries, /\.limit\(boundedLimit\)/);
});

test("game overview uses exact count-only source queries", () => {
  const page = source("src/app/games/[game]/page.tsx");

  assert.match(page, /sourceRecordCount: sourceRecordCountRes\.count \?\? 0/);
  assert.match(page, /\.select\("id", \{ count: "exact", head: true \}\)/);
  assert.match(page, /\.order\("fetched_at", \{ ascending: false \}\)/);
  assert.doesNotMatch(page, /\.limit\(5000\)/);
  assert.doesNotMatch(page, /sourceRecords: \(/);
});

test("Lorcana franchise and promo routes avoid request-time catalog scans", () => {
  const franchises = source("src/app/games/[game]/franchises/page.tsx");
  const optimizedFranchises = section(
    franchises,
    "async function loadFranchisesUncached",
    "function loadFranchises("
  );
  const promos = source("src/app/games/[game]/promos/page.tsx");
  const migration = source(
    "supabase/migrations/20260811123500_public_lorcana_franchise_summaries.sql"
  );

  assert.match(optimizedFranchises, /rpc\("get_public_lorcana_franchise_summaries"/);
  assert.match(optimizedFranchises, /isMissingPostgrestRpcError/);
  assert.match(optimizedFranchises, /loadLorcanaFranchiseSummaryFallbackRows/);
  assert.doesNotMatch(optimizedFranchises, /\.from\("cards"\)/);
  assert.match(
    source("src/lib/public-page-summaries.ts"),
    /async function loadLorcanaFranchiseSummaryFallbackRows/
  );
  assert.doesNotMatch(franchises, /force-dynamic/);
  assert.match(franchises, /publicGameStaticParams/);
  assert.match(migration, /group by trim\(cards\.attribute\)/);
  assert.match(migration, /cards\.region = 'en'/);

  assert.doesNotMatch(promos, /force-dynamic/);
  assert.match(promos, /generateStaticParams/);
  assert.match(promos, /CatalogPageShell/);
  assert.match(promos, /variant:\s*"PROMO"/);
  assert.match(promos, /lockedFilters=\{\{ variant: "PROMO" \}\}/);
  assert.doesNotMatch(promos, /redirect\(/);
});
