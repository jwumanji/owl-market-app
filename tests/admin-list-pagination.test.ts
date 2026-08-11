import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function assertCompleteListHelpers(contents: string) {
  assert.match(contents, /const DATABASE_PAGE_SIZE = 500/);
  assert.match(contents, /const ID_QUERY_CHUNK_SIZE = 100/);
  assert.match(contents, /async function fetchPagedRows/);
  assert.match(contents, /loadPage\(from, from \+ DATABASE_PAGE_SIZE - 1\)/);
  assert.match(contents, /if \(page\.length < DATABASE_PAGE_SIZE\) break/);
  assert.match(contents, /async function fetchRowsForIdChunks/);
  assert.match(contents, /ids\.slice\(index, index \+ ID_QUERY_CHUNK_SIZE\)/);
  assert.match(contents, /customCardIds\.slice\(index, index \+ ID_QUERY_CHUNK_SIZE\)/);
}

test("order admin reads page complete game-scoped collections", () => {
  const contents = source("src/app/admin/orders/order-data.ts");
  assertCompleteListHelpers(contents);

  assert.match(contents, /fetchPagedRows<OrderItemRow>[\s\S]*?\.from\("customer_order_items"\)/);
  assert.match(contents, /fetchPagedRows<InventoryQueryRow>[\s\S]*?\.from\("inventory_items"\)/);
  assert.match(contents, /fetchPagedRows<OrderRow>[\s\S]*?\.select\(ORDER_SELECT\)/);
  assert.match(contents, /fetchPagedRows<OrderRow>[\s\S]*?\.select\(LEGACY_ORDER_SELECT\)/);
  assert.match(contents, /fetchRowsForIdChunks<OrderItemRow>/);
  assert.match(contents, /fetchRowsForIdChunks<InventoryQueryRow>/);
  assert.match(contents, /fetchRowsForIdChunks<CardLookupRow>/);
  assert.match(
    contents,
    /fetchPagedRows<Pick<OrderItemRow, "inventory_item_id">>[\s\S]*?\.order\("inventory_item_id"\)[\s\S]*?\.range\(from, to\)/
  );
  assert.match(contents, /\.order\("created_at", \{ ascending: false \}\)[\s\S]*?\.order\("id", \{ ascending: false \}\)/);
  assert.doesNotMatch(contents, /\.limit\(5000\)/);
});

test("bundle admin reads page complete game-scoped collections", () => {
  const contents = source("src/app/admin/bundles/bundle-data.ts");
  assertCompleteListHelpers(contents);

  assert.match(contents, /fetchPagedRows<BundleItemRow>[\s\S]*?\.from\("inventory_bundle_items"\)/);
  assert.match(contents, /fetchPagedRows<InventoryQueryRow>[\s\S]*?\.from\("inventory_items"\)/);
  assert.match(contents, /fetchPagedRows<BundleRow>[\s\S]*?\.select\(BUNDLE_SELECT\)/);
  assert.match(contents, /fetchRowsForIdChunks<BundleItemRow>/);
  assert.match(contents, /fetchRowsForIdChunks<InventoryQueryRow>/);
  assert.match(contents, /fetchRowsForIdChunks<CardLookupRow>/);
  assert.match(
    contents,
    /fetchPagedRows<Pick<BundleItemRow, "inventory_item_id">>[\s\S]*?\.order\("inventory_item_id"\)[\s\S]*?\.range\(from, to\)/
  );
  assert.match(contents, /\.order\("updated_at", \{ ascending: false \}\)[\s\S]*?\.order\("id", \{ ascending: false \}\)/);
  assert.doesNotMatch(contents, /\.limit\(5000\)/);
});
