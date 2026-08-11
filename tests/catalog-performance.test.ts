import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("catalog landing pages are ISR shells executed near the database", () => {
  const page = source("src/app/games/[game]/catalog/page.tsx");
  const shell = source("src/app/games/[game]/catalog/CatalogPageShell.tsx");
  const vercel = source("vercel.json");

  assert.match(page, /export const revalidate = 3600/);
  assert.deepEqual(JSON.parse(vercel).regions, ["bom1"]);
  assert.doesNotMatch(page, /force-dynamic/);
  assert.doesNotMatch(page, /searchParams:\s*Promise/);
  assert.match(page, /CatalogPageShell/);
  assert.match(shell, /CatalogExplorer/);
  assert.doesNotMatch(page, /sets\.reduce\(/);
});

test("catalog data uses one projected RPC and a 50-card cursor page", () => {
  const loader = source("src/lib/public-catalog.ts");

  assert.match(loader, /CATALOG_PAGE_SIZE\s*=\s*50/);
  assert.match(loader, /rpc\(["']get_public_catalog_page["']/);
  assert.match(loader, /p_after_card_number/);
  assert.match(loader, /p_after_card_id/);
  assert.match(loader, /p_after_rank/);
  assert.match(loader, /p_limit/);
  assert.match(loader, /isMissingPostgrestRpcError/);
  assert.doesNotMatch(loader, /sets\.reduce\(/);
});

test("public catalog API runs in Mumbai and differentiates browse/search caching", () => {
  const route = source("src/app/api/public/catalog/route.ts");
  const vercel = source("vercel.json");

  assert.match(route, /export const runtime = ["']nodejs["']/);
  assert.deepEqual(JSON.parse(vercel).regions, ["bom1"]);
  assert.match(route, /s-maxage=3600/);
  assert.match(route, /stale-while-revalidate/);
  assert.match(route, /s-maxage=60/);
  for (const filter of ["set", "rarity", "variant", "domain", "type", "franchise", "q"]) {
    assert.match(route, new RegExp(`optionalParam\\(searchParams, ["']${filter}["']`));
  }
  assert.match(route, /searchParams\.get\(["']cursor["']\)/);
  assert.match(route, /value\.v !== 1/);
});

test("catalog explorer avoids RSC navigation and speculative card-detail loads", () => {
  const explorer = source("src/app/games/[game]/catalog/CatalogExplorer.tsx");
  const styles = source("src/app/games/[game]/catalog/catalog.css");

  assert.match(explorer, /AbortController/);
  assert.match(explorer, /250/);
  assert.match(explorer, /history\.(?:pushState|replaceState)/);
  assert.match(explorer, /prefetch=\{false\}/);
  assert.match(explorer, /Load more/);
  assert.match(explorer, /\/api\/public\/catalog/);
  assert.match(styles, /\.catalog-search input\s*\{\s*flex:\s*0 0 40px;/);
});

test("catalog RPC filters before limiting and exposes a deterministic cursor", () => {
  const migration = source(
    "supabase/migrations/20260811130000_public_catalog_page.sql"
  );

  assert.match(migration, /create or replace function public\.get_public_catalog_page\(/i);
  assert.match(migration, /returns jsonb/i);
  assert.match(migration, /\bstable\b/i);
  assert.match(migration, /security definer/i);
  assert.match(migration, /set search_path = public/i);
  assert.match(migration, /card_search_documents/i);
  assert.match(migration, /count\(\*\)/i);
  assert.match(migration, /p_limit[^\n]*default 50/i);
  assert.match(migration, /p_after_card_number/i);
  assert.match(migration, /p_after_card_id/i);
  assert.match(migration, /order by[\s\S]{0,500}card_number[\s\S]{0,200}id/i);
  assert.match(migration, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function[\s\S]*to service_role/i);
});

test("performance audit benchmarks default and searched catalogs for every game", () => {
  const audit = source("scripts/audit-public-performance.mjs");

  assert.match(audit, /"one-piece"/);
  assert.match(audit, /riftbound/);
  assert.match(audit, /lorcana/);
  assert.match(audit, /\/api\/public\/catalog\?game=/);
  assert.match(audit, /catalog search/);
  assert.match(audit, /TTFB p50/);
});
