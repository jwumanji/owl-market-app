import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const requireFromTest = createRequire(import.meta.url);
const pagePath = path.resolve("src/app/admin/inventory/page.tsx");
const pageSource = fs.readFileSync(pagePath, "utf8");
const pageJavaScript = ts.transpileModule(pageSource, {
  compilerOptions: {
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const tabsPath = path.resolve("src/app/admin/inventory/InventoryTabs.tsx");
const tabsSource = fs.readFileSync(tabsPath, "utf8");
const tabsJavaScript = ts.transpileModule(tabsSource, {
  compilerOptions: {
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const shellPath = path.resolve("src/app/admin/inventory/InventoryShell.tsx");
const shellSource = fs.readFileSync(shellPath, "utf8");
const shellJavaScript = ts.transpileModule(shellSource, {
  compilerOptions: {
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

type CenteringCeiling = "PSA_10" | "PSA_9" | "PSA_8" | "PSA_7" | "BELOW_PSA_7";

type InventoryShellProps = {
  items: Array<{ id: string; centering_ceiling?: CenteringCeiling | null }>;
  initialPsa10CandidatesOnly?: boolean;
  statusQuantities?: Record<string, number>;
  psa10CandidateCount?: number;
  standaloneShippingItemCount?: number;
  currentPage?: number;
  totalPages?: number;
};

type QueryCall = {
  table: string;
  column?: string;
  value?: unknown;
  columns?: string;
};

function inventoryItem(id: string, ceiling?: CenteringCeiling | null) {
  return {
    id,
    created_at: "2026-05-15T00:00:00.000Z",
    card_id: `card-${id}`,
    manual_card_name: null,
    manual_card_number: null,
    manual_set_code: null,
    catalog_match_status: "matched",
    item_nickname: null,
    pending_card_match: false,
    inventory_type: "raw",
    status: "new",
    quantity: 1,
    graded_rating: null,
    certification_number: null,
    custom_image_front_url: null,
    custom_image_back_url: null,
    customer_name: null,
    shipping_tracking: null,
    shipping_label_url: null,
    shipped_at: null,
    sale_channel: null,
    sold_date: null,
    sold_price: null,
    acquired_at: null,
    cost_basis: null,
    purchased_from: null,
    notes: null,
    inventory_centering_latest: ceiling ? [{ psa_ceiling: ceiling }] : [],
  };
}

function cardForInventoryItem(row: ReturnType<typeof inventoryItem>) {
  return {
    id: row.card_id,
    name: `Card ${row.id}`,
    image_url: null,
    image_url_small: null,
    card_number: "OP01-001",
    sets: { code: "OP01" },
  };
}

function makeThenableQuery<T>(
  resultFactory: (range: { from: number; to: number } | null) => { data: T[]; error: null; count?: number }
) {
  let requestedRange: { from: number; to: number } | null = null;
  const query = {
    select(columns: string, options?: { count?: string; head?: boolean }) {
      void columns;
      void options;
      return query;
    },
    eq(column: string, value: string) {
      void column;
      void value;
      return query;
    },
    in(column: string, values: string[]) {
      void column;
      void values;
      return query;
    },
    order(column: string, options?: { ascending?: boolean }) {
      void column;
      void options;
      return query;
    },
    range(from: number, to: number) {
      requestedRange = { from, to };
      return query;
    },
    then<TResult1 = { data: T[]; error: null; count?: number }, TResult2 = never>(
      onfulfilled?: ((value: { data: T[]; error: null; count?: number }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(resultFactory(requestedRange)).then(onfulfilled, onrejected);
    },
  };

  return query;
}

function loadPage(
  rows = [
    inventoryItem("psa10", "PSA_10"),
    inventoryItem("psa9", "PSA_9"),
    inventoryItem("unmeasured", null),
  ],
  options: { dashboardRpcMissing?: boolean; responseCap?: number } = {}
) {
  const calls: QueryCall[] = [];
  const shellProps: InventoryShellProps[] = [];
  const redirects: string[] = [];
  const cards = new Map(rows.map((row) => [row.card_id, cardForInventoryItem(row)]));

  const supabase = {
    from(table: string) {
      if (table === "inventory_items") {
        const filters: QueryCall[] = [];
        const query = makeThenableQuery((range) => {
          const hasPsa10Filter = filters.some(
            (call) => call.column === "inventory_centering_latest.psa_ceiling" && call.value === "PSA_10"
          );
          const statusFilter = filters.find((call) => call.column === "status")?.value;
          const filteredRows = rows
            .filter((row) => !hasPsa10Filter || row.inventory_centering_latest[0]?.psa_ceiling === "PSA_10")
            .filter((row) => !statusFilter || row.status === statusFilter);
          const rangeEnd = range
            ? Math.min(range.to + 1, range.from + (options.responseCap ?? Number.POSITIVE_INFINITY))
            : filteredRows.length;
          return {
            data: range ? filteredRows.slice(range.from, rangeEnd) : filteredRows,
            error: null,
            count: filteredRows.length,
          };
        });

        return {
          ...query,
          select(columns: string, options?: { count?: string; head?: boolean }) {
            void options;
            calls.push({ table, columns });
            return this;
          },
          eq(column: string, value: string) {
            const call = { table, column, value };
            filters.push(call);
            calls.push(call);
            return this;
          },
        };
      }

      if (table === "cards") {
        let ids: string[] = [];
        const query = makeThenableQuery(() => ({
          data: ids.map((id) => cards.get(id)).filter(Boolean) as ReturnType<typeof cardForInventoryItem>[],
          error: null,
        }));

        return {
          ...query,
          select(columns: string) {
            calls.push({ table, columns });
            return this;
          },
          in(column: string, values: string[]) {
            calls.push({ table, column, value: values });
            ids = values;
            return this;
          },
        };
      }

      if (table === "customer_orders" || table === "customer_order_items") {
        return makeThenableQuery(() => ({ data: [], error: null, count: 0 }));
      }

      throw new Error(`Unexpected table ${table}`);
    },
    rpc(name: string) {
      assert.equal(name, "get_inventory_dashboard_summary");
      if (options.dashboardRpcMissing) {
        return Promise.resolve({
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function get_inventory_dashboard_summary in the schema cache",
          },
        });
      }
      return Promise.resolve({
        data: ["new", "grading", "sale", "ship", "sold"].map((status) => {
          const statusRows = rows.filter((row) => row.status === status);
          const psa10Rows = statusRows.filter(
            (row) => row.inventory_centering_latest[0]?.psa_ceiling === "PSA_10"
          );
          return {
            status,
            total_quantity: statusRows.reduce((sum, row) => sum + row.quantity, 0),
            psa10_quantity: psa10Rows.reduce((sum, row) => sum + row.quantity, 0),
            psa10_item_count: psa10Rows.length,
            standalone_shipping_item_count: status === "ship" ? statusRows.length : 0,
            open_shipping_order_count: 0,
            shipped_order_count: 0,
          };
        }),
        error: null,
      });
    },
  };

  const mocks: Record<string, unknown> = {
    "../AdminGameSwitcher": {
      __esModule: true,
      default() {
        return React.createElement("div", { "data-testid": "admin-game-switcher" });
      },
    },
    "./InventoryShell": {
      __esModule: true,
      default(props: InventoryShellProps) {
        shellProps.push(props);
        return React.createElement(
          "div",
          {
            "data-testid": "inventory-shell",
            "data-candidate-filter": String(props.initialPsa10CandidatesOnly),
          },
          props.items.map((item) => `${item.id}:${item.centering_ceiling ?? "none"}`).join("|")
        );
      },
    },
    "../orders/order-data": {
      loadOrderSummaries() {
        return Promise.resolve({ data: [], error: null });
      },
    },
    "../bundles/bundle-data": {
      loadBundleSummaries() {
        return Promise.resolve({ data: [], error: null });
      },
    },
    "@/lib/admin-games": {
      loadAdminGameOptions() {
        return Promise.resolve([{ slug: "one_piece", name: "One Piece Card Game", isPublic: true }]);
      },
    },
    "@/lib/admin-user": {
      getCurrentAdminUser() {
        return Promise.resolve(null);
      },
    },
    "@/lib/game-scope": {
      resolveGameScope() {
        return Promise.resolve({
          game: {
            id: "game-one-piece",
            slug: "one_piece",
            routeSlug: "one-piece",
            name: "One Piece Card Game",
            isActive: true,
            isPublic: true,
            metadata: { route_slug: "one-piece" },
          },
          error: null,
        });
      },
    },
    "@/lib/private-custom-cards": {
      isMissingPrivateCustomCardsError() {
        return false;
      },
      loadPrivateCustomCardsByIds() {
        return Promise.resolve({ cards: new Map(), error: null });
      },
    },
    "@/lib/inventory-options": {
      CATALOG_MATCH_STATUSES: ["matched", "needs_match", "custom_verified"],
    },
    "@/lib/supabase-server": {
      createServiceClient() {
        return supabase;
      },
    },
    "@/lib/supabase-rpc-errors": {
      isMissingPostgrestRpcError(error: { code?: string } | null) {
        return error?.code === "PGRST202";
      },
    },
    "next/navigation": {
      redirect(href: string) {
        redirects.push(href);
        throw new Error(`NEXT_REDIRECT:${href}`);
      },
    },
  };

  function localRequire(specifier: string) {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }

    return requireFromTest(specifier);
  }

  const moduleStub = {
    exports: {} as {
      default: (props: {
        searchParams?: { centering?: string; status?: string; page?: string };
      }) => Promise<React.ReactElement>;
    },
  };
  const context = vm.createContext({
    console,
    exports: moduleStub.exports,
    module: moduleStub,
    process,
    require: localRequire,
    URLSearchParams,
  });

  vm.runInContext(pageJavaScript, context, { filename: pagePath });

  return {
    Page: moduleStub.exports.default,
    calls,
    shellProps,
    redirects,
  };
}

function loadInventoryTabsHelpers() {
  const mocks: Record<string, unknown> = {
    "@/lib/customer-orders": {
      displayCustomerOrderNumber() {
        return "ORDER-1";
      },
    },
    "@/lib/inventory-options": {
      GRADED_RATINGS: ["PSA 10", "PSA 9", "BGS 9.5"],
    },
    "@/lib/game-scope": {
      DEFAULT_PUBLIC_GAME_DB_SLUG: "one_piece",
    },
  };

  function localRequire(specifier: string) {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }

    return requireFromTest(specifier);
  }

  const moduleStub = {
    exports: {} as {
      renderCenteringCeilingBadge: (ceiling?: CenteringCeiling | null) => React.ReactNode;
      shouldShowItemForPsa10Candidates: (
        item: { centering_ceiling?: CenteringCeiling | null },
        enabled: boolean
      ) => boolean;
    },
  };
  const context = vm.createContext({
    console,
    exports: moduleStub.exports,
    module: moduleStub,
    process,
    require: localRequire,
  });

  vm.runInContext(tabsJavaScript, context, { filename: tabsPath });
  return moduleStub.exports;
}

function loadInventoryShellHelpers() {
  const mocks: Record<string, unknown> = {
    "next/navigation": {
      useRouter() {
        return { push() {} };
      },
    },
    "./InventoryTabs": {
      __esModule: true,
      default() {
        return null;
      },
    },
    "@/lib/game-scope": {
      DEFAULT_PUBLIC_GAME_DB_SLUG: "one_piece",
    },
  };

  function localRequire(specifier: string) {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) return mocks[specifier];
    return requireFromTest(specifier);
  }

  const moduleStub = {
    exports: {} as {
      applyStatusQuantityDeltas: (
        initial: Record<string, number>,
        before: Array<{ status: string; quantity: number }>,
        after: Array<{ status: string; quantity: number }>
      ) => Record<string, number>;
    },
  };
  const context = vm.createContext({
    console,
    exports: moduleStub.exports,
    module: moduleStub,
    process,
    require: localRequire,
  });

  vm.runInContext(shellJavaScript, context, { filename: shellPath });
  return moduleStub.exports;
}

test("inventory page leaves PSA 10 candidate filter off and attaches latest centering ceilings", async () => {
  const { Page, calls, shellProps } = loadPage();

  const element = await Page({});
  const html = renderToStaticMarkup(element);

  assert.match(html, /data-candidate-filter="false"/);
  assert.deepEqual(shellProps[0].items.map((item) => `${item.id}:${item.centering_ceiling ?? "none"}`), [
    "psa10:PSA_10",
    "psa9:PSA_9",
    "unmeasured:none",
  ]);
  assert.equal(shellProps[0].statusQuantities?.new, 3);
  assert.equal(shellProps[0].psa10CandidateCount, 1);
  assert.ok(
    calls.some((call) =>
      call.columns?.includes(
        "inventory_centering_latest!centering_measurements_inventory_item_game_fk(psa_ceiling)"
      )
    )
  );
  assert.ok(calls.some((call) => call.column === "game_id" && call.value === "game-one-piece"));
  assert.ok(!calls.some((call) => call.column === "inventory_centering_latest.psa_ceiling"));
});

test("inventory page applies PSA 10 candidate filter with an inner latest-view join", async () => {
  const { Page, calls, shellProps } = loadPage();

  const element = await Page({ searchParams: { centering: "psa10" } });
  const html = renderToStaticMarkup(element);

  assert.match(html, /data-candidate-filter="true"/);
  assert.deepEqual(shellProps[0].items.map((item) => item.id), ["psa10"]);
  assert.equal(shellProps[0].statusQuantities?.new, 1);
  assert.equal(shellProps[0].psa10CandidateCount, 1);
  assert.ok(
    calls.some((call) =>
      call.columns?.includes(
        "inventory_centering_latest!centering_measurements_inventory_item_game_fk!inner(psa_ceiling)"
      )
    )
  );
  assert.ok(
    calls.some((call) => call.column === "inventory_centering_latest.psa_ceiling" && call.value === "PSA_10")
  );
});

test("inventory dashboard fallback scans past a response cap and keeps totals exact", async () => {
  const rows = [
    { ...inventoryItem("new-psa10", "PSA_10"), status: "new", quantity: 2 },
    { ...inventoryItem("ship-psa10", "PSA_10"), status: "ship", quantity: 1 },
    { ...inventoryItem("sold-psa9", "PSA_9"), status: "sold", quantity: 3 },
    { ...inventoryItem("ship-unmeasured", null), status: "ship", quantity: 1 },
    { ...inventoryItem("grading-unmeasured", null), status: "grading", quantity: 4 },
  ];
  const { Page, shellProps } = loadPage(rows, {
    dashboardRpcMissing: true,
    responseCap: 2,
  });

  const element = await Page({});
  const html = renderToStaticMarkup(element);

  assert.equal(shellProps.length, 1, html);
  assert.deepEqual({ ...shellProps[0].statusQuantities }, {
    new: 2,
    grading: 4,
    sale: 0,
    ship: 2,
    sold: 3,
  });
  assert.equal(shellProps[0].psa10CandidateCount, 2);
  assert.equal(shellProps[0].standaloneShippingItemCount, 2);
});

test("inventory page redirects an out-of-range page before issuing its paged query", async () => {
  const { Page, redirects } = loadPage();

  await assert.rejects(
    () => Page({ searchParams: { page: "999", centering: "psa10" } }),
    /NEXT_REDIRECT:\/admin\/inventory\?centering=psa10/
  );
  assert.deepEqual(redirects, ["/admin/inventory?centering=psa10"]);

  const invalidPage = loadPage();
  await assert.rejects(
    () => invalidPage.Page({ searchParams: { page: "0" } }),
    /NEXT_REDIRECT:\/admin\/inventory/
  );
  assert.deepEqual(invalidPage.redirects, ["/admin/inventory"]);
});

test("inventory centering badge renders only when a latest measurement exists", () => {
  const helpers = loadInventoryTabsHelpers();

  const badgeHtml = renderToStaticMarkup(
    React.createElement(React.Fragment, null, helpers.renderCenteringCeilingBadge("PSA_10"))
  );
  const absentBadge = helpers.renderCenteringCeilingBadge(null);

  assert.match(badgeHtml, /PSA 10/);
  assert.match(badgeHtml, /text-gain/);
  assert.equal(absentBadge, null);
  assert.equal(helpers.shouldShowItemForPsa10Candidates({ centering_ceiling: "PSA_10" }, true), true);
  assert.equal(helpers.shouldShowItemForPsa10Candidates({ centering_ceiling: "PSA_9" }, true), false);
  assert.equal(helpers.shouldShowItemForPsa10Candidates({ centering_ceiling: null }, false), true);
});

test("inventory status totals apply successful page mutations to the global baseline", () => {
  const { applyStatusQuantityDeltas } = loadInventoryShellHelpers();
  const totals = applyStatusQuantityDeltas(
    { new: 10, grading: 2, sale: 4, ship: 5, sold: 8 },
    [
      { status: "new", quantity: 2 },
      { status: "ship", quantity: 1 },
    ],
    [
      { status: "sale", quantity: 2 },
      { status: "ship", quantity: 3 },
      { status: "sold", quantity: 1 },
    ]
  );

  assert.deepEqual({ ...totals }, { new: 8, grading: 2, sale: 6, ship: 7, sold: 9 });
});
