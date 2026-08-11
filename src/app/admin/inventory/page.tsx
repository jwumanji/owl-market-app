import InventoryShell from "./InventoryShell";
import AdminGameSwitcher from "../AdminGameSwitcher";
import { redirect } from "next/navigation";
import type { CenteringCeiling, InventoryRow } from "./InventoryTabs";
import { loadBundleSummaries } from "../bundles/bundle-data";
import { loadOrderSummaries } from "../orders/order-data";
import { getCurrentAdminUser } from "@/lib/admin-user";
import {
  isMissingPrivateCustomCardsError,
  loadPrivateCustomCardsByIds,
  type PrivateCustomCardRow,
} from "@/lib/private-custom-cards";
import { resolveGameScope } from "@/lib/game-scope";
import { loadAdminGameOptions, type AdminGameOption } from "@/lib/admin-games";
import { createServiceClient } from "@/lib/supabase-server";
import { isMissingPostgrestRpcError } from "@/lib/supabase-rpc-errors";
import { CATALOG_MATCH_STATUSES, type CatalogMatchStatus, type GradedRating } from "@/lib/inventory-options";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Inventory - Moon Market",
};

type InventoryQueryRow = {
  id: string;
  created_at: string | null;
  card_id: string | null;
  custom_card_id: string | null;
  manual_card_name: string | null;
  manual_card_number: string | null;
  manual_set_code: string | null;
  catalog_match_status: CatalogMatchStatus | null;
  item_nickname: string | null;
  pending_card_match: boolean | null;
  inventory_type: "raw" | "damaged" | "graded" | "sealed";
  status: "new" | "grading" | "sale" | "ship" | "sold";
  quantity: number;
  graded_rating: GradedRating | null;
  certification_number: string | null;
  custom_image_front_url: string | null;
  custom_image_back_url: string | null;
  customer_name: string | null;
  shipping_tracking: string | null;
  shipping_label_url: string | null;
  shipped_at: string | null;
  sale_channel: "not_sold" | "ebay" | "fb" | "instagram" | "in_person" | "traded" | null;
  sold_date: string | null;
  sold_price: string | number | null;
  acquired_at: string | null;
  cost_basis: string | number | null;
  purchased_from: "facebook" | "ebay" | "instagram" | "direct_person" | "event" | null;
  notes: string | null;
  inventory_centering_latest?: InventoryCenteringLatestRelation;
};

type InventoryCenteringLatestRelation =
  | { psa_ceiling: string | null }
  | { psa_ceiling: string | null }[]
  | null;

type CardLookupRow = {
  id: string;
  name: string | null;
  image_url: string | null;
  image_url_small: string | null;
  card_number: string | null;
  sets: { code: string | null } | { code: string | null }[] | null;
};

type InventoryPageSearchParams = {
  [key: string]: string | string[] | undefined;
  status?: string | string[];
  centering?: string | string[];
  game?: string | string[];
  page?: string | string[];
};

const INVENTORY_STATUS_FILTERS = ["new", "grading", "sale", "ship", "sold"] as const;
type InventoryStatusFilter = (typeof INVENTORY_STATUS_FILTERS)[number];
type InventoryStatusQuantities = Record<InventoryStatusFilter, number>;
type InventoryDashboardSummary = {
  statusQuantities: InventoryStatusQuantities;
  psa10StatusQuantities: InventoryStatusQuantities;
  psa10CandidateCount: number;
  psa10CandidateQuantity: number;
  standaloneShippingItemCount: number;
  openShippingOrderCount: number;
  shippedOrderCount: number;
  error: { message: string } | null;
};
const CENTERING_CEILING_VALUES = new Set<CenteringCeiling>(["PSA_10", "PSA_9", "PSA_8", "PSA_7", "BELOW_PSA_7"]);
const INVENTORY_PAGE_SIZE = 100;
const INVENTORY_FALLBACK_PAGE_SIZE = 1000;
const INVENTORY_DASHBOARD_RPC = "get_inventory_dashboard_summary";

function getInitialStatusFilter(searchParams?: InventoryPageSearchParams): InventoryStatusFilter | "all" {
  const status = Array.isArray(searchParams?.status) ? searchParams?.status[0] : searchParams?.status;

  return INVENTORY_STATUS_FILTERS.includes(status as InventoryStatusFilter) ? (status as InventoryStatusFilter) : "all";
}

function getInitialPsa10CandidatesOnly(searchParams?: InventoryPageSearchParams) {
  const centering = Array.isArray(searchParams?.centering) ? searchParams?.centering[0] : searchParams?.centering;

  return centering === "psa10";
}

function getInitialGame(searchParams?: InventoryPageSearchParams) {
  const game = Array.isArray(searchParams?.game) ? searchParams?.game[0] : searchParams?.game;
  return game?.trim() || null;
}

function getInitialPage(searchParams?: InventoryPageSearchParams) {
  const page = Array.isArray(searchParams?.page) ? searchParams?.page[0] : searchParams?.page;
  if (page === undefined) return { value: 1, invalid: false };

  const parsed = Number(page);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? { value: parsed, invalid: false }
    : { value: 1, invalid: true };
}

function emptyStatusQuantities(): InventoryStatusQuantities {
  return { new: 0, grading: 0, sale: 0, ship: 0, sold: 0 };
}

function inventoryPageHref(searchParams: InventoryPageSearchParams | undefined, page: number) {
  const params = new URLSearchParams();
  for (const [key, rawValue] of Object.entries(searchParams ?? {})) {
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (typeof value === "string") params.append(key, value);
    }
  }

  if (page <= 1) params.delete("page");
  else params.set("page", String(page));

  const query = params.toString();
  return query ? `/admin/inventory?${query}` : "/admin/inventory";
}

const INVENTORY_SELECT_WITH_PSA = `
  id, created_at, card_id, custom_card_id, manual_card_name, manual_card_number, manual_set_code, catalog_match_status, item_nickname, pending_card_match,
  inventory_type, status, quantity, graded_rating, certification_number, custom_image_front_url, custom_image_back_url,
  customer_name, shipping_tracking, shipping_label_url, shipped_at,
  sale_channel, sold_date, sold_price, acquired_at, cost_basis, purchased_from, notes
`;

const INVENTORY_SELECT_BASE = `
  id, created_at, card_id, custom_card_id, manual_card_name, manual_card_number, manual_set_code, catalog_match_status, item_nickname, pending_card_match,
  inventory_type, status, quantity, graded_rating,
  customer_name, shipping_tracking, shipping_label_url, shipped_at,
  sale_channel, sold_date, sold_price, acquired_at, cost_basis, purchased_from, notes
`;

const INVENTORY_SELECT_WITH_PSA_LEGACY_MATCH = `
  id, created_at, card_id, custom_card_id, manual_card_name, manual_card_number, manual_set_code, item_nickname, pending_card_match,
  inventory_type, status, quantity, graded_rating, certification_number, custom_image_front_url, custom_image_back_url,
  customer_name, shipping_tracking, shipping_label_url, shipped_at,
  sale_channel, sold_date, sold_price, acquired_at, cost_basis, purchased_from, notes
`;

const INVENTORY_SELECT_BASE_LEGACY_MATCH = `
  id, created_at, card_id, custom_card_id, manual_card_name, manual_card_number, manual_set_code, item_nickname, pending_card_match,
  inventory_type, status, quantity, graded_rating,
  customer_name, shipping_tracking, shipping_label_url, shipped_at,
  sale_channel, sold_date, sold_price, acquired_at, cost_basis, purchased_from, notes
`;

const CATALOG_MATCH_STATUS_VALUES = new Set<string>(CATALOG_MATCH_STATUSES);
const INVENTORY_CENTERING_LATEST_RELATION =
  "inventory_centering_latest!centering_measurements_inventory_item_game_fk";

function inventorySelectWithCentering(columns: string, psa10CandidatesOnly: boolean) {
  return `${columns}, ${INVENTORY_CENTERING_LATEST_RELATION}${psa10CandidatesOnly ? "!inner" : ""}(psa_ceiling)`;
}

function isMissingPsaColumnsError(error: { message?: string } | null) {
  return Boolean(
    error?.message &&
      (
        error.message.includes("certification_number") ||
        error.message.includes("custom_image_front_url") ||
        error.message.includes("custom_image_back_url")
      )
  );
}

function isMissingCatalogMatchStatusError(error: { message?: string } | null) {
  return Boolean(error?.message && error.message.includes("catalog_match_status"));
}

function isMissingCustomCardIdError(error: { message?: string } | null) {
  return Boolean(error?.message && error.message.includes("custom_card_id"));
}

function stripCustomCardIdColumn(columns: string) {
  return columns.replace("custom_card_id, ", "");
}

function normalizeCatalogMatchStatus(row: InventoryQueryRow): CatalogMatchStatus {
  if (row.catalog_match_status && CATALOG_MATCH_STATUS_VALUES.has(row.catalog_match_status)) {
    return row.catalog_match_status;
  }

  if (row.card_id) return "matched";
  if (row.custom_card_id) return "custom_verified";
  if (row.pending_card_match) return "needs_match";
  return "custom_verified";
}

function normalizeCenteringCeiling(relation: InventoryCenteringLatestRelation): CenteringCeiling | null {
  const latest = Array.isArray(relation) ? relation[0] : relation;
  const ceiling = latest?.psa_ceiling;

  return CENTERING_CEILING_VALUES.has(ceiling as CenteringCeiling) ? (ceiling as CenteringCeiling) : null;
}

function toInventoryRow(
  row: InventoryQueryRow,
  cardMap: Map<string, CardLookupRow>,
  customCardMap: Map<string, PrivateCustomCardRow>
): InventoryRow {
  const card = row.card_id ? cardMap.get(row.card_id) ?? null : null;
  const customCard = row.custom_card_id ? customCardMap.get(row.custom_card_id) ?? null : null;
  const set = Array.isArray(card?.sets) ? card?.sets[0] : card?.sets;
  const catalogStatus = normalizeCatalogMatchStatus(row);

  return {
    id: row.id,
    created_at: row.created_at,
    inventory_type: row.inventory_type,
    status: row.status,
    quantity: row.quantity,
    item_nickname: row.item_nickname,
    custom_card_id: row.custom_card_id,
    graded_rating: row.graded_rating,
    certification_number: row.certification_number,
    custom_image_front_url: row.custom_image_front_url,
    custom_image_back_url: row.custom_image_back_url,
    customer_name: row.customer_name,
    shipping_tracking: row.shipping_tracking,
    shipping_label_url: row.shipping_label_url,
    shipped_at: row.shipped_at,
    sale_channel: row.sale_channel,
    sold_date: row.sold_date,
    sold_price: row.sold_price,
    acquired_at: row.acquired_at,
    cost_basis: row.cost_basis,
    purchased_from: row.purchased_from,
    notes: row.notes,
    catalog_match_status: catalogStatus,
    pending_card_match: catalogStatus === "needs_match",
    centering_ceiling: normalizeCenteringCeiling(row.inventory_centering_latest ?? null),
    card: {
      name: card?.name ?? customCard?.name ?? row.manual_card_name ?? null,
      image_url: card?.image_url ?? customCard?.image_url ?? null,
      image_url_small: card?.image_url_small ?? customCard?.image_url_small ?? null,
      card_number: card?.card_number ?? customCard?.card_number ?? row.manual_card_number ?? null,
      set_code: set?.code ?? customCard?.set_code ?? row.manual_set_code ?? null,
    },
  };
}

async function loadInventoryDashboardSummary(
  supabase: ReturnType<typeof createServiceClient>,
  gameId: string
): Promise<InventoryDashboardSummary> {
  const statusQuantities = emptyStatusQuantities();
  const psa10StatusQuantities = emptyStatusQuantities();
  const summaryResult = await supabase.rpc(INVENTORY_DASHBOARD_RPC, {
    p_game_id: gameId,
  });

  if (!summaryResult.error) {
    let psa10CandidateCount = 0;
    let psa10CandidateQuantity = 0;
    let standaloneShippingItemCount = 0;
    let openShippingOrderCount = 0;
    let shippedOrderCount = 0;
    for (const row of (summaryResult.data ?? []) as Array<{
      status: string;
      total_quantity: number | string;
      psa10_quantity: number | string;
      psa10_item_count: number | string;
      standalone_shipping_item_count: number | string;
      open_shipping_order_count: number | string;
      shipped_order_count: number | string;
    }>) {
      if (INVENTORY_STATUS_FILTERS.includes(row.status as InventoryStatusFilter)) {
        const status = row.status as InventoryStatusFilter;
        statusQuantities[status] = Number(row.total_quantity) || 0;
        psa10StatusQuantities[status] = Number(row.psa10_quantity) || 0;
        psa10CandidateCount += Number(row.psa10_item_count) || 0;
        psa10CandidateQuantity += Number(row.psa10_quantity) || 0;
        standaloneShippingItemCount += Number(row.standalone_shipping_item_count) || 0;
        openShippingOrderCount = Math.max(openShippingOrderCount, Number(row.open_shipping_order_count) || 0);
        shippedOrderCount = Math.max(shippedOrderCount, Number(row.shipped_order_count) || 0);
      }
    }
    return {
      statusQuantities,
      psa10StatusQuantities,
      psa10CandidateCount,
      psa10CandidateQuantity,
      standaloneShippingItemCount,
      openShippingOrderCount,
      shippedOrderCount,
      error: null,
    };
  }

  if (!isMissingPostgrestRpcError(summaryResult.error, INVENTORY_DASHBOARD_RPC)) {
    return {
      statusQuantities,
      psa10StatusQuantities,
      psa10CandidateCount: 0,
      psa10CandidateQuantity: 0,
      standaloneShippingItemCount: 0,
      openShippingOrderCount: 0,
      shippedOrderCount: 0,
      error: summaryResult.error,
    };
  }

  // Deploy-safe fallback while the bounded summary RPC rolls out. Scan every
  // row in a stable order so PostgREST's per-response cap cannot truncate totals.
  let psa10CandidateCount = 0;
  let psa10CandidateQuantity = 0;
  const fallbackShippingItemIds = new Set<string>();
  for (let from = 0; ; ) {
    const fallback = await supabase
      .from("inventory_items")
      .select(`
        id,
        status,
        quantity,
        ${INVENTORY_CENTERING_LATEST_RELATION}(psa_ceiling)
      `, { count: "exact" })
      .eq("game_id", gameId)
      .order("id", { ascending: true })
      .range(from, from + INVENTORY_FALLBACK_PAGE_SIZE - 1);

    if (fallback.error) {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount: 0,
        error: fallback.error,
      };
    }

    if (typeof fallback.count !== "number") {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount: 0,
        error: { message: "Could not verify the complete inventory fallback row count." },
      };
    }

    const rows = (fallback.data ?? []) as unknown as Array<{
      id: string;
      status: string;
      quantity: number | string;
      inventory_centering_latest?: InventoryCenteringLatestRelation;
    }>;
    for (const row of rows) {
      if (!INVENTORY_STATUS_FILTERS.includes(row.status as InventoryStatusFilter)) continue;
      const status = row.status as InventoryStatusFilter;
      const quantity = Number(row.quantity) || 0;
      statusQuantities[status] += quantity;
      if (status === "ship") fallbackShippingItemIds.add(row.id);

      if (normalizeCenteringCeiling(row.inventory_centering_latest ?? null) === "PSA_10") {
        psa10StatusQuantities[status] += quantity;
        psa10CandidateCount += 1;
        psa10CandidateQuantity += quantity;
      }
    }

    if (from + rows.length >= fallback.count) break;
    if (rows.length === 0) {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount: 0,
        error: { message: "Inventory fallback paging stopped before every row was loaded." },
      };
    }
    from += rows.length;
  }

  const openOrderIds = new Set<string>();
  let shippedOrderCount = 0;
  for (let from = 0; ; ) {
    const fallbackOrders = await supabase
      .from("customer_orders")
      .select("id, marked_shipped", { count: "exact" })
      .eq("game_id", gameId)
      .order("id", { ascending: true })
      .range(from, from + INVENTORY_FALLBACK_PAGE_SIZE - 1);

    if (fallbackOrders.error) {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount,
        error: fallbackOrders.error,
      };
    }

    if (typeof fallbackOrders.count !== "number") {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount,
        error: { message: "Could not verify the complete customer order fallback row count." },
      };
    }

    const rows = (fallbackOrders.data ?? []) as Array<{
      id: string;
      marked_shipped: boolean;
    }>;
    for (const row of rows) {
      if (row.marked_shipped) shippedOrderCount += 1;
      else openOrderIds.add(row.id);
    }

    if (from + rows.length >= fallbackOrders.count) break;
    if (rows.length === 0) {
      return {
        statusQuantities,
        psa10StatusQuantities,
        psa10CandidateCount,
        psa10CandidateQuantity,
        standaloneShippingItemCount: 0,
        openShippingOrderCount: 0,
        shippedOrderCount,
        error: { message: "Customer order fallback paging stopped before every row was loaded." },
      };
    }
    from += rows.length;
  }

  const openOrderInventoryItemIds = new Set<string>();
  if (openOrderIds.size > 0) {
    for (let from = 0; ; ) {
      const fallbackOrderItems = await supabase
        .from("customer_order_items")
        .select("id, order_id, inventory_item_id", { count: "exact" })
        .eq("game_id", gameId)
        .order("id", { ascending: true })
        .range(from, from + INVENTORY_FALLBACK_PAGE_SIZE - 1);

      if (fallbackOrderItems.error) {
        return {
          statusQuantities,
          psa10StatusQuantities,
          psa10CandidateCount,
          psa10CandidateQuantity,
          standaloneShippingItemCount: 0,
          openShippingOrderCount: openOrderIds.size,
          shippedOrderCount,
          error: fallbackOrderItems.error,
        };
      }

      if (typeof fallbackOrderItems.count !== "number") {
        return {
          statusQuantities,
          psa10StatusQuantities,
          psa10CandidateCount,
          psa10CandidateQuantity,
          standaloneShippingItemCount: 0,
          openShippingOrderCount: openOrderIds.size,
          shippedOrderCount,
          error: { message: "Could not verify the complete order item fallback row count." },
        };
      }

      const rows = (fallbackOrderItems.data ?? []) as Array<{
        order_id: string;
        inventory_item_id: string;
      }>;
      for (const row of rows) {
        if (openOrderIds.has(row.order_id)) openOrderInventoryItemIds.add(row.inventory_item_id);
      }

      if (from + rows.length >= fallbackOrderItems.count) break;
      if (rows.length === 0) {
        return {
          statusQuantities,
          psa10StatusQuantities,
          psa10CandidateCount,
          psa10CandidateQuantity,
          standaloneShippingItemCount: 0,
          openShippingOrderCount: openOrderIds.size,
          shippedOrderCount,
          error: { message: "Order item fallback paging stopped before every row was loaded." },
        };
      }
      from += rows.length;
    }
  }

  const standaloneShippingItemCount = Array.from(fallbackShippingItemIds).reduce(
    (count, itemId) => count + (openOrderInventoryItemIds.has(itemId) ? 0 : 1),
    0
  );

  return {
    statusQuantities,
    psa10StatusQuantities,
    psa10CandidateCount,
    psa10CandidateQuantity,
    standaloneShippingItemCount,
    openShippingOrderCount: openOrderIds.size,
    shippedOrderCount,
    error: null,
  };
}

async function loadFilteredInventoryCount(
  supabase: ReturnType<typeof createServiceClient>,
  gameId: string,
  statusFilter: InventoryStatusFilter | "all",
  psa10CandidatesOnly: boolean
) {
  let query = supabase
    .from("inventory_items")
    .select(psa10CandidatesOnly ? inventorySelectWithCentering("id", true) : "id", {
      count: "exact",
      head: true,
    })
    .eq("game_id", gameId);

  if (statusFilter !== "all") query = query.eq("status", statusFilter);
  if (psa10CandidatesOnly) {
    query = query.eq("inventory_centering_latest.psa_ceiling", "PSA_10");
  }

  const result = await query;
  if (!result.error && typeof result.count !== "number") {
    return {
      count: 0,
      error: { message: "Could not verify the complete filtered inventory row count." },
    };
  }
  return { count: result.count ?? 0, error: result.error };
}

export default async function AdminInventoryPage(
  props: {
    searchParams?: Promise<InventoryPageSearchParams | Promise<InventoryPageSearchParams>>;
  }
) {
  const searchParams = await props.searchParams;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const initialStatusFilter = getInitialStatusFilter(resolvedSearchParams);
  const initialPsa10CandidatesOnly = getInitialPsa10CandidatesOnly(resolvedSearchParams);
  const initialGame = getInitialGame(resolvedSearchParams);
  const initialPageRequest = getInitialPage(resolvedSearchParams);
  const initialPage = initialPageRequest.value;
  let supabase;
  let configError: string | null = null;

  try {
    supabase = createServiceClient();
  } catch (error) {
    configError = error instanceof Error ? error.message : "Supabase service client is not configured correctly.";
  }

  let migrationWarning: string | null = null;
  let gameScopeError: string | null = null;
  let gameId: string | null = null;
  let gameSlug: string | null = null;
  let gameOptions: AdminGameOption[] = [];

  if (supabase) {
    const [gameResult, gamesResult] = await Promise.all([
      resolveGameScope(supabase, initialGame, { defaultToOnePiece: true }),
      loadAdminGameOptions(supabase).catch(() => [] as AdminGameOption[]),
    ]);
    gameOptions = gamesResult;
    if (gameResult.error) {
      gameScopeError = gameResult.error.message;
    } else {
      gameId = gameResult.game.id;
      gameSlug = gameResult.game.slug;
    }
  }

  const inventoryCountResult = supabase && gameId
    ? await loadFilteredInventoryCount(
        supabase,
        gameId,
        initialStatusFilter,
        initialPsa10CandidatesOnly
      )
    : { count: 0, error: null };
  const inventoryCount = inventoryCountResult.count;
  const totalPages = Math.max(1, Math.ceil(inventoryCount / INVENTORY_PAGE_SIZE));

  if (
    supabase &&
    gameId &&
    !inventoryCountResult.error &&
    (initialPageRequest.invalid || initialPage > totalPages)
  ) {
    redirect(inventoryPageHref(resolvedSearchParams, initialPageRequest.invalid ? 1 : totalPages));
  }

  const currentPage = Math.min(initialPage, totalPages);
  const pageOffset = (currentPage - 1) * INVENTORY_PAGE_SIZE;

  const inventoryResult = supabase && gameId
    ? await (() => {
        let query = supabase
          .from("inventory_items")
          .select(inventorySelectWithCentering(INVENTORY_SELECT_WITH_PSA, initialPsa10CandidatesOnly))
          .eq("game_id", gameId);

        if (initialStatusFilter !== "all") {
          query = query.eq("status", initialStatusFilter);
        }
        if (initialPsa10CandidatesOnly) {
          query = query.eq("inventory_centering_latest.psa_ceiling", "PSA_10");
        }

        return query
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(pageOffset, pageOffset + INVENTORY_PAGE_SIZE - 1);
      })()
    : { data: null, error: null };

  let data: unknown[] | null = inventoryResult.data as unknown[] | null;
  let error = inventoryResult.error;

  if (
    supabase &&
    gameId &&
    (
      isMissingPsaColumnsError(inventoryResult.error) ||
      isMissingCatalogMatchStatusError(inventoryResult.error) ||
      isMissingCustomCardIdError(inventoryResult.error)
    )
  ) {
    const missingPsaColumns = isMissingPsaColumnsError(inventoryResult.error);
    const missingCatalogMatchStatus = isMissingCatalogMatchStatusError(inventoryResult.error);
    const missingCustomCardId = isMissingCustomCardIdError(inventoryResult.error);
    migrationWarning = [
      missingPsaColumns
        ? "PSA fields are not available yet. Run schema-migration-v14-inventory-psa-scans.sql in Supabase to enable PSA certs and scan images."
        : null,
      missingCatalogMatchStatus
        ? "Catalog match status is not available yet. Run schema-migration-v17-inventory-catalog-match-status.sql in Supabase to enable custom verified inventory items."
        : null,
      missingCustomCardId
        ? "Private custom cards are not available yet. Run schema-migration-v25-private-custom-cards.sql in Supabase to enable private matching."
        : null,
    ].filter(Boolean).join(" ");
    const fallbackInventorySelectBase: string = missingPsaColumns
      ? missingCatalogMatchStatus
        ? INVENTORY_SELECT_BASE_LEGACY_MATCH
        : INVENTORY_SELECT_BASE
      : missingCatalogMatchStatus
        ? INVENTORY_SELECT_WITH_PSA_LEGACY_MATCH
        : INVENTORY_SELECT_WITH_PSA;
    const fallbackInventorySelect = missingCustomCardId
      ? stripCustomCardIdColumn(fallbackInventorySelectBase)
      : fallbackInventorySelectBase;
    let fallbackQuery = supabase
      .from("inventory_items")
      .select(inventorySelectWithCentering(fallbackInventorySelect, initialPsa10CandidatesOnly))
      .eq("game_id", gameId);

    if (initialStatusFilter !== "all") {
      fallbackQuery = fallbackQuery.eq("status", initialStatusFilter);
    }
    if (initialPsa10CandidatesOnly) {
      fallbackQuery = fallbackQuery.eq("inventory_centering_latest.psa_ceiling", "PSA_10");
    }

    const baseResult = await fallbackQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(pageOffset, pageOffset + INVENTORY_PAGE_SIZE - 1);
    data = ((baseResult.data ?? []) as unknown as Record<string, unknown>[]).map((row) => ({
      ...row,
      ...(missingPsaColumns
        ? {
            certification_number: null,
            custom_image_front_url: null,
            custom_image_back_url: null,
          }
        : {}),
      ...(missingCatalogMatchStatus ? { catalog_match_status: null } : {}),
      ...(missingCustomCardId ? { custom_card_id: null } : {}),
    }));
    error = baseResult.error;
  }

  const inventoryRows = (data ?? []) as unknown as InventoryQueryRow[];
  const cardIds = Array.from(new Set(inventoryRows.map((row) => row.card_id).filter(Boolean))) as string[];
  const customCardIds = Array.from(new Set(inventoryRows.map((row) => row.custom_card_id).filter(Boolean))) as string[];
  let cardMap = new Map<string, CardLookupRow>();
  let customCardMap = new Map<string, PrivateCustomCardRow>();
  let cardError: { message: string } | null = null;

  if (supabase && gameId && cardIds.length > 0) {
    const cardsRes = await supabase
      .from("cards")
      .select(`
        id, name, image_url, image_url_small, card_number,
        sets!cards_set_game_fk (code)
      `)
      .in("id", cardIds)
      .eq("game_id", gameId);

    cardError = cardsRes.error;
    cardMap = new Map(((cardsRes.data ?? []) as unknown as CardLookupRow[]).map((card) => [card.id, card]));
  }

  if (supabase && gameId && customCardIds.length > 0) {
    const currentUser = await getCurrentAdminUser();
    const customCardsRes = await loadPrivateCustomCardsByIds(supabase, currentUser?.id ?? null, customCardIds, gameId);
    if (customCardsRes.error && !isMissingPrivateCustomCardsError(customCardsRes.error)) {
      cardError = customCardsRes.error;
    } else {
      customCardMap = customCardsRes.cards;
    }
  }

  const items = inventoryRows.map((row) => toInventoryRow(row, cardMap, customCardMap));
  const [dashboardSummary, orderResult, bundleResult] = await Promise.all([
    supabase && gameId
      ? loadInventoryDashboardSummary(supabase, gameId)
      : Promise.resolve<InventoryDashboardSummary>({
          statusQuantities: emptyStatusQuantities(),
          psa10StatusQuantities: emptyStatusQuantities(),
          psa10CandidateCount: 0,
          psa10CandidateQuantity: 0,
          standaloneShippingItemCount: 0,
          openShippingOrderCount: 0,
          shippedOrderCount: 0,
          error: null,
        }),
    supabase && gameSlug
      ? loadOrderSummaries(gameSlug)
      : Promise.resolve({ data: [], error: null }),
    supabase && gameSlug
      ? loadBundleSummaries(gameSlug)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const totalQuantity = initialPsa10CandidatesOnly
    ? dashboardSummary.psa10CandidateQuantity
    : Object.values(dashboardSummary.statusQuantities).reduce((sum, quantity) => sum + quantity, 0);

  return (
    <section className="mx-auto max-w-[1920px] px-5 py-8 sm:px-7 lg:px-10 xl:px-12">
      <div className="admin-page-head">
        <div>
          <p className="admin-eyebrow">Internal Tool</p>
          <h1 className="admin-title">Inventory</h1>
          <p className="admin-subline">
            Track cards by condition and movement stage: New, Grading, For Sale, Need Shipping, and Sold.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {gameSlug && (
            <AdminGameSwitcher
              activeGameSlug={gameSlug}
              games={gameOptions}
            />
          )}
          <div className="admin-stat-card">
            <div className="lbl">Total Quantity</div>
            <div className="val">{totalQuantity}</div>
          </div>
        </div>
      </div>

      {configError || gameScopeError || inventoryCountResult.error || error || cardError || dashboardSummary.error ? (
        <div className="rounded-lg border border-loss-2/40 bg-[#FBE3E3] p-4 text-base text-ink">
          Inventory query failed: {configError ?? gameScopeError ?? inventoryCountResult.error?.message ?? error?.message ?? cardError?.message ?? dashboardSummary.error?.message}
        </div>
      ) : (
        <>
          {migrationWarning && (
            <div className="mb-4 rounded-lg border border-gold bg-[#FBF0DA] p-4 text-sm font-semibold text-ink">
              {migrationWarning}
            </div>
          )}
          <InventoryShell
            key={`${gameSlug ?? "unknown"}:${initialStatusFilter}:${initialPsa10CandidatesOnly ? "psa10" : "all"}:${currentPage}`}
            items={items}
            orders={orderResult.data}
            ordersError={orderResult.error}
            bundles={bundleResult.data}
            bundlesError={bundleResult.error}
            initialStatusFilter={initialStatusFilter}
            initialPsa10CandidatesOnly={initialPsa10CandidatesOnly}
            gameSlug={gameSlug ?? undefined}
            statusQuantities={
              initialPsa10CandidatesOnly
                ? dashboardSummary.psa10StatusQuantities
                : dashboardSummary.statusQuantities
            }
            psa10CandidateCount={dashboardSummary.psa10CandidateCount}
            standaloneShippingItemCount={dashboardSummary.standaloneShippingItemCount}
            openShippingOrderCount={dashboardSummary.openShippingOrderCount}
            shippedOrderCount={dashboardSummary.shippedOrderCount}
            currentPage={currentPage}
            pageSize={INVENTORY_PAGE_SIZE}
            totalItems={inventoryCount}
            totalPages={totalPages}
          />
        </>
      )}
    </section>
  );
}
