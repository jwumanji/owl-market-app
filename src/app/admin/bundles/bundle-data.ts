import { createServiceClient } from "@/lib/supabase-server";
import { getCurrentAdminUser } from "@/lib/admin-user";
import { resolveGameScope } from "@/lib/game-scope";
import {
  isMissingPrivateCustomCardsError,
  loadPrivateCustomCardsByIds,
  type PrivateCustomCardRow,
} from "@/lib/private-custom-cards";
import type { GradedRating, InventoryStatus, InventoryType } from "@/lib/inventory-options";
import type { SaleChannel } from "@/lib/sale-options";
import type { BundleInventoryItem, InventoryBundleFormValue, InventoryBundleSummary } from "./bundle-types";

type LoadResult<T> = {
  data: T;
  error: string | null;
};

type InventoryQueryRow = {
  id: string;
  created_at: string | null;
  card_id: string | null;
  custom_card_id: string | null;
  manual_card_name: string | null;
  manual_card_number: string | null;
  manual_set_code: string | null;
  item_nickname: string | null;
  inventory_type: InventoryType;
  status: InventoryStatus;
  quantity: number;
  graded_rating: GradedRating | null;
  certification_number: string | null;
  custom_image_front_url: string | null;
  custom_image_back_url: string | null;
  sale_channel: SaleChannel | null;
  sold_date: string | null;
  sold_price: string | number | null;
};

type CardLookupRow = {
  id: string;
  name: string | null;
  image_url: string | null;
  image_url_small: string | null;
  card_number: string | null;
  sets: { code: string | null } | { code: string | null }[] | null;
};

type BundleRow = {
  id: string;
  name: string;
  notes: string | null;
  status: InventoryStatus;
  sale_channel: SaleChannel | null;
  sold_date: string | null;
  sold_price: string | number | null;
  created_at: string | null;
  updated_at: string | null;
};

type BundleItemRow = {
  bundle_id: string;
  inventory_item_id: string;
};

const INVENTORY_SELECT = `
  id, created_at, card_id, custom_card_id, manual_card_name, manual_card_number, manual_set_code,
  item_nickname, inventory_type, status, quantity, graded_rating, certification_number,
  custom_image_front_url, custom_image_back_url, sale_channel, sold_date, sold_price
`;

const BUNDLE_SELECT = "id, name, notes, status, sale_channel, sold_date, sold_price, created_at, updated_at";
const DATABASE_PAGE_SIZE = 500;
const ID_QUERY_CHUNK_SIZE = 100;

type QueryError = { message: string };
type QueryPage<T> = { data: T[] | null; error: QueryError | null };
type CompleteQuery<T> = { data: T[]; error: QueryError | null };

async function fetchPagedRows<T>(
  loadPage: (from: number, to: number) => PromiseLike<QueryPage<T>>
): Promise<CompleteQuery<T>> {
  const rows: T[] = [];

  for (let from = 0; ; from += DATABASE_PAGE_SIZE) {
    const result = await loadPage(from, from + DATABASE_PAGE_SIZE - 1);
    if (result.error) return { data: [], error: result.error };

    const page = result.data ?? [];
    rows.push(...page);
    if (page.length < DATABASE_PAGE_SIZE) break;
  }

  return { data: rows, error: null };
}

async function fetchRowsForIdChunks<T>(
  ids: string[],
  loadPage: (ids: string[], from: number, to: number) => PromiseLike<QueryPage<T>>
): Promise<CompleteQuery<T>> {
  const rows: T[] = [];

  for (let index = 0; index < ids.length; index += ID_QUERY_CHUNK_SIZE) {
    const idChunk = ids.slice(index, index + ID_QUERY_CHUNK_SIZE);
    const result = await fetchPagedRows((from, to) => loadPage(idChunk, from, to));
    if (result.error) return { data: [], error: result.error };
    rows.push(...result.data);
  }

  return { data: rows, error: null };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

async function resolveDefaultGameId(supabase: ReturnType<typeof createServiceClient>, game?: string | null) {
  const gameResult = await resolveGameScope(supabase, game, { defaultToOnePiece: true });
  if (gameResult.error) throw new Error(gameResult.error.message);
  return gameResult.game.id;
}

function toBundleFormValue(bundle: BundleRow, inventoryItemIds: string[]): InventoryBundleFormValue {
  return {
    id: bundle.id,
    name: bundle.name,
    notes: bundle.notes,
    status: bundle.status,
    sale_channel: bundle.sale_channel ?? "not_sold",
    sold_date: bundle.sold_date,
    sold_price: bundle.sold_price,
    inventory_item_ids: inventoryItemIds,
  };
}

function toInventoryItem(
  row: InventoryQueryRow,
  cardMap: Map<string, CardLookupRow>,
  customCardMap: Map<string, PrivateCustomCardRow>
): BundleInventoryItem {
  const card = row.card_id ? cardMap.get(row.card_id) ?? null : null;
  const customCard = row.custom_card_id ? customCardMap.get(row.custom_card_id) ?? null : null;
  const set = Array.isArray(card?.sets) ? card?.sets[0] : card?.sets;

  return {
    id: row.id,
    created_at: row.created_at,
    inventory_type: row.inventory_type,
    status: row.status,
    quantity: row.quantity,
    item_nickname: row.item_nickname,
    graded_rating: row.graded_rating,
    certification_number: row.certification_number,
    custom_image_front_url: row.custom_image_front_url,
    custom_image_back_url: row.custom_image_back_url,
    sale_channel: row.sale_channel,
    sold_date: row.sold_date,
    sold_price: row.sold_price,
    card: {
      name: card?.name ?? customCard?.name ?? row.manual_card_name ?? null,
      image_url: card?.image_url ?? customCard?.image_url ?? null,
      image_url_small: card?.image_url_small ?? customCard?.image_url_small ?? null,
      card_number: card?.card_number ?? customCard?.card_number ?? row.manual_card_number ?? null,
      set_code: set?.code ?? customCard?.set_code ?? row.manual_set_code ?? null,
    },
  };
}

async function hydrateInventoryRows(rows: InventoryQueryRow[], gameId: string): Promise<BundleInventoryItem[]> {
  const cardIds = Array.from(new Set(rows.map((row) => row.card_id).filter(Boolean))) as string[];
  const customCardIds = Array.from(new Set(rows.map((row) => row.custom_card_id).filter(Boolean))) as string[];
  const supabase = createServiceClient();
  let cardMap = new Map<string, CardLookupRow>();
  const customCardMap = new Map<string, PrivateCustomCardRow>();

  if (cardIds.length > 0) {
    const cardsRes = await fetchRowsForIdChunks<CardLookupRow>(
      cardIds,
      (idChunk, from, to) => supabase
        .from("cards")
        .select(`
          id, name, image_url, image_url_small, card_number,
          sets!cards_set_game_fk (code)
        `)
        .eq("game_id", gameId)
        .in("id", idChunk)
        .order("id")
        .range(from, to)
    );

    if (cardsRes.error) {
      throw new Error(cardsRes.error.message);
    }

    cardMap = new Map(cardsRes.data.map((card) => [card.id, card]));
  }

  if (customCardIds.length > 0) {
    const currentUser = await getCurrentAdminUser();
    for (let index = 0; index < customCardIds.length; index += ID_QUERY_CHUNK_SIZE) {
      const customCardsRes = await loadPrivateCustomCardsByIds(
        supabase,
        currentUser?.id ?? null,
        customCardIds.slice(index, index + ID_QUERY_CHUNK_SIZE),
        gameId
      );
      if (customCardsRes.error) {
        if (isMissingPrivateCustomCardsError(customCardsRes.error)) break;
        throw new Error(customCardsRes.error.message);
      }
      for (const [id, card] of customCardsRes.cards) customCardMap.set(id, card);
    }
  }

  return rows.map((row) => toInventoryItem(row, cardMap, customCardMap));
}

export async function loadBundleInventory(currentBundleId?: string, game?: string | null): Promise<LoadResult<BundleInventoryItem[]>> {
  try {
    const supabase = createServiceClient();
    const gameId = await resolveDefaultGameId(supabase, game);
    const assignedRes = await fetchPagedRows<BundleItemRow>((from, to) => supabase
      .from("inventory_bundle_items")
      .select("bundle_id, inventory_item_id")
      .eq("game_id", gameId)
      .order("bundle_id")
      .order("inventory_item_id")
      .range(from, to));

    if (assignedRes.error) {
      return { data: [], error: assignedRes.error.message };
    }

    const assignedRows = assignedRes.data;
    const currentBundleItemIds = new Set(
      assignedRows.filter((row) => row.bundle_id === currentBundleId).map((row) => row.inventory_item_id)
    );
    const blockedItemIds = new Set(
      assignedRows.filter((row) => row.bundle_id !== currentBundleId).map((row) => row.inventory_item_id)
    );

    const inventoryRes = await fetchPagedRows<InventoryQueryRow>((from, to) => supabase
      .from("inventory_items")
      .select(INVENTORY_SELECT)
      .eq("game_id", gameId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));

    if (inventoryRes.error) {
      return { data: [], error: inventoryRes.error.message };
    }

    const rows = inventoryRes.data.filter((row) => {
      if (blockedItemIds.has(row.id)) return false;
      if (currentBundleItemIds.has(row.id)) return true;
      return row.status !== "sold";
    });
    const items = await hydrateInventoryRows(rows, gameId);

    return { data: items, error: null };
  } catch (error) {
    return { data: [], error: errorMessage(error) };
  }
}

export async function loadBundleSummaries(game?: string | null): Promise<LoadResult<InventoryBundleSummary[]>> {
  try {
    const supabase = createServiceClient();
    const gameId = await resolveDefaultGameId(supabase, game);
    const bundlesRes = await fetchPagedRows<BundleRow>((from, to) => supabase
      .from("inventory_bundles")
      .select(BUNDLE_SELECT)
      .eq("game_id", gameId)
      .order("updated_at", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));

    if (bundlesRes.error) {
      return { data: [], error: bundlesRes.error.message };
    }

    const bundles = bundlesRes.data;
    if (bundles.length === 0) {
      return { data: [], error: null };
    }

    const bundleIds = bundles.map((bundle) => bundle.id);
    const linksRes = await fetchRowsForIdChunks<BundleItemRow>(
      bundleIds,
      (bundleIdChunk, from, to) => supabase
        .from("inventory_bundle_items")
        .select("bundle_id, inventory_item_id")
        .eq("game_id", gameId)
        .in("bundle_id", bundleIdChunk)
        .order("bundle_id")
        .order("inventory_item_id")
        .range(from, to)
    );

    if (linksRes.error) {
      return { data: [], error: linksRes.error.message };
    }

    const links = linksRes.data;
    const inventoryIds = Array.from(new Set(links.map((link) => link.inventory_item_id)));
    let inventoryItems: BundleInventoryItem[] = [];

    if (inventoryIds.length > 0) {
      const inventoryRes = await fetchRowsForIdChunks<InventoryQueryRow>(
        inventoryIds,
        (inventoryIdChunk, from, to) => supabase
          .from("inventory_items")
          .select(INVENTORY_SELECT)
          .eq("game_id", gameId)
          .in("id", inventoryIdChunk)
          .order("id")
          .range(from, to)
      );

      if (inventoryRes.error) {
        return { data: [], error: inventoryRes.error.message };
      }

      inventoryItems = await hydrateInventoryRows(inventoryRes.data, gameId);
    }

    const inventoryMap = new Map(inventoryItems.map((item) => [item.id, item]));
    const itemsByBundle = new Map<string, BundleInventoryItem[]>();
    const inventoryIdsByBundle = new Map<string, string[]>();
    links.forEach((link) => {
      const inventoryIds = inventoryIdsByBundle.get(link.bundle_id) ?? [];
      inventoryIds.push(link.inventory_item_id);
      inventoryIdsByBundle.set(link.bundle_id, inventoryIds);
      const item = inventoryMap.get(link.inventory_item_id);
      if (!item) return;
      const items = itemsByBundle.get(link.bundle_id) ?? [];
      items.push(item);
      itemsByBundle.set(link.bundle_id, items);
    });

    return {
      data: bundles.map((bundle) => ({
        ...toBundleFormValue(
          bundle,
          inventoryIdsByBundle.get(bundle.id) ?? []
        ),
        created_at: bundle.created_at,
        updated_at: bundle.updated_at,
        items: itemsByBundle.get(bundle.id) ?? [],
      })),
      error: null,
    };
  } catch (error) {
    return { data: [], error: errorMessage(error) };
  }
}

export async function loadBundleForEdit(bundleId: string, game?: string | null): Promise<LoadResult<InventoryBundleFormValue | null>> {
  try {
    const supabase = createServiceClient();
    const gameId = await resolveDefaultGameId(supabase, game);
    const bundleRes = await supabase
      .from("inventory_bundles")
      .select(BUNDLE_SELECT)
      .eq("id", bundleId)
      .eq("game_id", gameId)
      .single();

    if (bundleRes.error) {
      return { data: null, error: bundleRes.error.message };
    }

    const linksRes = await fetchPagedRows<Pick<BundleItemRow, "inventory_item_id">>((from, to) => supabase
      .from("inventory_bundle_items")
      .select("inventory_item_id")
      .eq("bundle_id", bundleId)
      .eq("game_id", gameId)
      .order("inventory_item_id")
      .range(from, to));

    if (linksRes.error) {
      return { data: null, error: linksRes.error.message };
    }

    return {
      data: toBundleFormValue(
        bundleRes.data as BundleRow,
        linksRes.data.map((row) => row.inventory_item_id)
      ),
      error: null,
    };
  } catch (error) {
    return { data: null, error: errorMessage(error) };
  }
}
