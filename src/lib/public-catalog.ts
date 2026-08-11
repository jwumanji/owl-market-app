import "server-only";

import { unstable_cache } from "next/cache";
import { catalogCardCost, catalogCardDomains, catalogCardType } from "@/lib/catalog-card-fields";
import { normalizeMarketAlias } from "@/lib/card-market-names";
import {
  resolveGameScope,
} from "@/lib/game-scope";
import { LORCANA_DB_SLUG } from "@/lib/games/lorcana";
import {
  RIFTBOUND_CARD_TYPES,
  RIFTBOUND_DOMAINS,
} from "@/lib/games/riftbound-catalog";
import { createServiceClient } from "@/lib/supabase-server";
import { isMissingPostgrestRpcError } from "@/lib/supabase-rpc-errors";

export const PUBLIC_CATALOG_PAGE_SIZE = 50;

export type PublicCatalogFilters = {
  set?: string;
  rarity?: string;
  variant?: string;
  domain?: string;
  type?: string;
  franchise?: string;
  query?: string;
};

export type PublicCatalogCursor = {
  rank: number | null;
  cardNumber: string | null;
  id: string;
};

export type PublicCatalogRequest = PublicCatalogFilters & {
  gameRouteSlug: string;
  cursor?: PublicCatalogCursor | null;
  limit?: number;
};

export type PublicCatalogGame = {
  id: string;
  slug: string;
  routeSlug: string;
  name: string;
  isActive: boolean;
  isPublic: boolean;
};

export type PublicCatalogSet = {
  id: string;
  slug: string;
  code: string | null;
  name: string;
  cardCount: number;
};

export type PublicCatalogTaxonomy = {
  id: string;
  code: string | null;
  name: string | null;
  sortOrder: number | null;
};

export type PublicCatalogCard = {
  id: string;
  cardImageId: string | null;
  cardNumber: string | null;
  name: string;
  marketName: string | null;
  rarity: string | null;
  variantLabel: string | null;
  setCode: string | null;
  setName: string | null;
  displayCost: string;
  displayType: string;
  displayDomains: string | null;
};

export type PublicCatalogPage = {
  ok: true;
  game: PublicCatalogGame;
  sets: PublicCatalogSet[];
  rarities: PublicCatalogTaxonomy[];
  variants: PublicCatalogTaxonomy[];
  cards: PublicCatalogCard[];
  totalCards: number;
  hasMore: boolean;
  nextCursor: PublicCatalogCursor | null;
};

export type PublicCatalogError = {
  ok: false;
  error: {
    code: string;
    message: string;
  };
};

export type PublicCatalogResult = PublicCatalogPage | PublicCatalogError;

type JsonRecord = Record<string, unknown>;

type FallbackSetRow = {
  id: string;
  slug: string;
  code: string | null;
  name: string;
  card_count: number | null;
};

type FallbackTaxonomyRow = {
  id: string;
  code: string | null;
  name: string | null;
  sort_order: number | null;
};

type FallbackCardRow = {
  id: string;
  card_image_id: string | null;
  card_number: string | null;
  name: string;
  market_name: string | null;
  rarity: string | null;
  variant_label: string | null;
  card_type: string | null;
  color: string[] | string | null;
  cost: number | string | null;
  types: string[] | string | null;
  game_payload: Record<string, unknown> | null;
  sets:
    | { code: string | null; name: string | null }
    | Array<{ code: string | null; name: string | null }>
    | null;
};

const FALLBACK_CARD_SELECT = `
  id,
  card_image_id,
  card_number,
  name,
  market_name,
  rarity,
  variant_label,
  card_type,
  color,
  cost,
  types,
  game_payload,
  sets!cards_set_game_fk (code, name)
`;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asNullableString(value: unknown): string | null {
  return value == null ? null : asString(value);
}

function asBoolean(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asDisplayText(value: unknown, fallback = "—") {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function asDisplayDomains(value: unknown): string | null {
  if (Array.isArray(value)) {
    const entries = value.map(asString).filter((entry): entry is string => Boolean(entry));
    return entries.length > 0 ? entries.join(", ") : null;
  }
  return asNullableString(value);
}

function parseTaxonomy(value: unknown): PublicCatalogTaxonomy | null {
  const row = asRecord(value);
  const id = asString(row?.id);
  if (!row || !id) return null;
  return {
    id,
    code: asNullableString(row.code),
    name: asNullableString(row.name),
    sortOrder: asFiniteNumber(row.sortOrder),
  };
}

function parseCursor(value: unknown): PublicCatalogCursor | null {
  const row = asRecord(value);
  const id = asString(row?.id);
  if (!row || !id) return null;
  return {
    rank: asFiniteNumber(row.rank),
    cardNumber: asNullableString(row.cardNumber),
    id,
  };
}

function parseRpcResult(value: unknown): PublicCatalogResult {
  const payload = asRecord(value);
  if (!payload) {
    return {
      ok: false,
      error: { code: "INVALID_CATALOG_PAYLOAD", message: "The catalog returned an invalid response." },
    };
  }

  if (payload.ok === false) {
    const error = asRecord(payload.error);
    return {
      ok: false,
      error: {
        code: asString(error?.code) ?? "CATALOG_UNAVAILABLE",
        message: asString(error?.message) ?? "Unable to load this catalog.",
      },
    };
  }

  const game = asRecord(payload.game);
  const gameId = asString(game?.id);
  const gameSlug = asString(game?.slug);
  const routeSlug = asString(game?.routeSlug);
  const gameName = asString(game?.name);
  if (payload.ok !== true || !game || !gameId || !gameSlug || !routeSlug || !gameName) {
    return {
      ok: false,
      error: { code: "INVALID_CATALOG_PAYLOAD", message: "The catalog returned incomplete game data." },
    };
  }

  const sets = Array.isArray(payload.sets)
    ? payload.sets.flatMap((value): PublicCatalogSet[] => {
        const row = asRecord(value);
        const id = asString(row?.id);
        const slug = asString(row?.slug);
        const name = asString(row?.name);
        if (!row || !id || !slug || !name) return [];
        return [{
          id,
          slug,
          code: asNullableString(row.code),
          name,
          cardCount: Math.max(0, Math.trunc(asFiniteNumber(row.cardCount) ?? 0)),
        }];
      })
    : [];

  const cards = Array.isArray(payload.cards)
    ? payload.cards.flatMap((value): PublicCatalogCard[] => {
        const row = asRecord(value);
        const id = asString(row?.id);
        const name = asString(row?.name);
        if (!row || !id || !name) return [];
        return [{
          id,
          cardImageId: asNullableString(row.cardImageId),
          cardNumber: asNullableString(row.cardNumber),
          name,
          marketName: asNullableString(row.marketName),
          rarity: asNullableString(row.rarity),
          variantLabel: asNullableString(row.variantLabel),
          setCode: asNullableString(row.setCode),
          setName: asNullableString(row.setName),
          displayCost: asDisplayText(row.displayCost),
          displayType: asDisplayText(row.displayType, "Catalog card"),
          displayDomains: asDisplayDomains(row.displayDomains),
        }];
      })
    : [];

  return {
    ok: true,
    game: {
      id: gameId,
      slug: gameSlug,
      routeSlug,
      name: gameName,
      isActive: asBoolean(game.isActive, true),
      isPublic: asBoolean(game.isPublic, true),
    },
    sets,
    rarities: Array.isArray(payload.rarities)
      ? payload.rarities.map(parseTaxonomy).filter((row): row is PublicCatalogTaxonomy => Boolean(row))
      : [],
    variants: Array.isArray(payload.variants)
      ? payload.variants.map(parseTaxonomy).filter((row): row is PublicCatalogTaxonomy => Boolean(row))
      : [],
    cards,
    totalCards: Math.max(0, Math.trunc(asFiniteNumber(payload.totalCards) ?? cards.length)),
    hasMore: asBoolean(payload.hasMore, false),
    nextCursor: parseCursor(payload.nextCursor),
  };
}

export function cleanPublicCatalogText(value: string | null | undefined, maxLength = 100) {
  return (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function normalizePublicCatalogRequest(request: PublicCatalogRequest): PublicCatalogRequest {
  const limit = Math.min(50, Math.max(1, Math.trunc(request.limit ?? PUBLIC_CATALOG_PAGE_SIZE)));
  return {
    gameRouteSlug: cleanPublicCatalogText(request.gameRouteSlug, 80),
    set: cleanPublicCatalogText(request.set, 100) || undefined,
    rarity: cleanPublicCatalogText(request.rarity, 100) || undefined,
    variant: cleanPublicCatalogText(request.variant, 100) || undefined,
    domain: cleanPublicCatalogText(request.domain, 100) || undefined,
    type: cleanPublicCatalogText(request.type, 100) || undefined,
    franchise: cleanPublicCatalogText(request.franchise, 100) || undefined,
    query: cleanPublicCatalogText(request.query, 80) || undefined,
    cursor: request.cursor
      ? {
          rank: asFiniteNumber(request.cursor.rank),
          cardNumber: typeof request.cursor.cardNumber === "string"
            ? request.cursor.cardNumber.slice(0, 120)
            : null,
          id: cleanPublicCatalogText(request.cursor.id, 64),
        }
      : null,
    limit,
  };
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function joinedFallbackSet(row: FallbackCardRow) {
  return Array.isArray(row.sets) ? row.sets[0] ?? null : row.sets;
}

async function loadPublicCatalogFallback(request: PublicCatalogRequest): Promise<PublicCatalogResult> {
  const supabase = createServiceClient({ cache: "no-store" });
  const gameResult = await resolveGameScope(supabase, request.gameRouteSlug, {
    defaultToOnePiece: false,
    publicOnly: true,
  });
  if (gameResult.error) {
    return {
      ok: false,
      error: { code: "GAME_NOT_FOUND", message: gameResult.error.message },
    };
  }

  const game = gameResult.game;
  const [setsResult, raritiesResult, variantsResult] = await Promise.all([
    supabase.from("sets").select("id, slug, code, name, card_count").eq("game_id", game.id).order("code"),
    supabase.from("game_rarities").select("id, code, name, sort_order").eq("game_id", game.id).order("sort_order"),
    supabase.from("game_variants").select("id, code, name, sort_order").eq("game_id", game.id).order("sort_order"),
  ]);
  if (setsResult.error) {
    return { ok: false, error: { code: setsResult.error.code ?? "CATALOG_QUERY_FAILED", message: setsResult.error.message } };
  }

  const sets = (setsResult.data ?? []) as FallbackSetRow[];
  const rarities = (raritiesResult.data ?? []) as FallbackTaxonomyRow[];
  const variants = (variantsResult.data ?? []) as FallbackTaxonomyRow[];
  const selectedSet = sets.find((set) => set.slug === request.set || set.code === request.set) ?? null;
  const selectedRarity = rarities.find((rarity) => rarity.code === request.rarity) ?? null;
  const selectedVariant = variants.find((variant) => variant.code === request.variant) ?? null;
  const selectedDomain = game.slug === "riftbound" && RIFTBOUND_DOMAINS.includes(request.domain as (typeof RIFTBOUND_DOMAINS)[number])
    ? request.domain ?? null
    : null;
  const selectedType = game.slug === "riftbound" && RIFTBOUND_CARD_TYPES.includes(request.type as (typeof RIFTBOUND_CARD_TYPES)[number])
    ? request.type ?? null
    : null;
  const selectedFranchise = game.slug === LORCANA_DB_SLUG ? request.franchise ?? null : null;
  const invalidFilter = (
    (request.set && !selectedSet) ||
    (request.rarity && !selectedRarity) ||
    (request.variant && !selectedVariant) ||
    (request.domain && !selectedDomain) ||
    (request.type && !selectedType) ||
    (request.franchise && !selectedFranchise)
  );
  if (invalidFilter) {
    return {
      ok: false,
      error: { code: "INVALID_FILTER", message: "One or more catalog filters are not valid for this game." },
    };
  }

  let searchIds: string[] | null = null;
  if (normalizeMarketAlias(request.query).length >= 2) {
    const searchResult = await supabase.rpc("search_card_ids_by_terms", {
      p_game_id: game.id,
      p_query: request.query,
      p_limit: 500,
    });
    if (!searchResult.error) {
      searchIds = Array.from(new Set(
        ((searchResult.data ?? []) as Array<{ card_id: string }>).map((row) => row.card_id),
      ));
    }
  }

  const fallbackTextQuery = request.query
    ? request.query.replace(/[,%()]/g, " ").replace(/\s+/g, " ").trim()
    : "";

  const applyCardFilters = (select: string, exactCount = false) => {
    let query = supabase
      .from("cards")
      .select(select, exactCount ? { count: "exact" } : undefined)
      .eq("game_id", game.id)
      .eq("region", "en");
    if (selectedSet) query = query.eq("set_id", selectedSet.id);
    if (selectedRarity) query = query.eq("rarity_id", selectedRarity.id);
    if (selectedVariant) query = query.eq("variant_id", selectedVariant.id);
    if (selectedDomain) query = query.contains("color", [selectedDomain]);
    if (selectedType) query = query.eq("card_type", selectedType);
    if (selectedFranchise) query = query.eq("attribute", selectedFranchise);
    if (fallbackTextQuery) {
      if (searchIds) {
        query = searchIds.length > 0
          ? query.in("id", searchIds)
          : query.eq("id", "00000000-0000-0000-0000-000000000000");
      } else {
        query = query.or([
          `name.ilike.%${fallbackTextQuery}%`,
          `market_name.ilike.%${fallbackTextQuery}%`,
          `card_number.ilike.%${fallbackTextQuery}%`,
        ].join(","));
      }
    }
    return query;
  };

  const limit = request.limit ?? PUBLIC_CATALOG_PAGE_SIZE;
  let rowsQuery = applyCardFilters(FALLBACK_CARD_SELECT)
    .order("card_number", { ascending: true, nullsFirst: false })
    .order("id", { ascending: true });
  if (request.cursor?.cardNumber) {
    rowsQuery = rowsQuery.gte("card_number", request.cursor.cardNumber);
  } else if (request.cursor?.id) {
    rowsQuery = rowsQuery.is("card_number", null).gt("id", request.cursor.id);
  }

  const [countResult, rowsResult] = await Promise.all([
    applyCardFilters("id", true).limit(1),
    rowsQuery.limit(limit + 101),
  ]);
  if (rowsResult.error) {
    return { ok: false, error: { code: rowsResult.error.code ?? "CATALOG_QUERY_FAILED", message: rowsResult.error.message } };
  }

  const rawRows = (rowsResult.data ?? []) as unknown as FallbackCardRow[];
  const pageCursor = request.cursor;
  const afterCursorRows = pageCursor
    ? rawRows.filter((row) => {
        if (pageCursor.cardNumber == null) return row.card_number == null && row.id > pageCursor.id;
        if (row.card_number !== pageCursor.cardNumber) return true;
        return row.id > pageCursor.id;
      })
    : rawRows;
  const pageRows = afterCursorRows.slice(0, limit);
  const cards = pageRows.map((row): PublicCatalogCard => {
    const set = joinedFallbackSet(row);
    return {
      id: row.id,
      cardImageId: row.card_image_id,
      cardNumber: row.card_number,
      name: row.name,
      marketName: row.market_name,
      rarity: row.rarity,
      variantLabel: row.variant_label,
      setCode: set?.code ?? null,
      setName: set?.name ?? null,
      displayCost: catalogCardCost(row),
      displayType: catalogCardType(row),
      displayDomains: catalogCardDomains(row),
    };
  });
  const last = pageRows.at(-1);
  const hasMore = afterCursorRows.length > limit;

  return {
    ok: true,
    game: {
      id: game.id,
      slug: game.slug,
      routeSlug: game.routeSlug,
      name: game.name,
      isActive: game.isActive,
      isPublic: game.isPublic,
    },
    sets: sets.map((set) => ({
      id: set.id,
      slug: set.slug,
      code: set.code,
      name: set.name,
      cardCount: set.card_count ?? 0,
    })),
    rarities: rarities.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      sortOrder: row.sort_order,
    })),
    variants: variants.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      sortOrder: row.sort_order,
    })),
    cards,
    totalCards: countResult.count ?? cards.length,
    hasMore,
    nextCursor: hasMore && last
      ? { rank: null, cardNumber: last.card_number, id: last.id }
      : null,
  };
}

export async function loadPublicCatalogPage(rawRequest: PublicCatalogRequest): Promise<PublicCatalogResult> {
  const request = normalizePublicCatalogRequest(rawRequest);
  if (!request.gameRouteSlug) {
    return { ok: false, error: { code: "GAME_REQUIRED", message: "A game is required." } };
  }
  if (request.cursor && !isUuid(request.cursor.id)) {
    return { ok: false, error: { code: "INVALID_CURSOR", message: "The catalog cursor is invalid." } };
  }

  const supabase = createServiceClient({ cache: "no-store" });
  const { data, error } = await supabase.rpc("get_public_catalog_page", {
    p_game_route_slug: request.gameRouteSlug,
    p_set: request.set ?? null,
    p_rarity: request.rarity ?? null,
    p_variant: request.variant ?? null,
    p_domain: request.domain ?? null,
    p_type: request.type ?? null,
    p_franchise: request.franchise ?? null,
    p_query: request.query ?? null,
    p_after_rank: request.cursor?.rank ?? null,
    p_after_card_number: request.cursor?.cardNumber ?? null,
    p_after_card_id: request.cursor?.id ?? null,
    p_limit: request.limit ?? PUBLIC_CATALOG_PAGE_SIZE,
  });

  if (error) {
    if (isMissingPostgrestRpcError(error, "get_public_catalog_page")) {
      return loadPublicCatalogFallback(request);
    }
    return {
      ok: false,
      error: { code: error.code ?? "CATALOG_QUERY_FAILED", message: error.message },
    };
  }
  return parseRpcResult(data);
}

export function loadPublicCatalogInitialPage(
  gameRouteSlug: string,
  filters: PublicCatalogFilters = {},
) {
  const normalized = normalizePublicCatalogRequest({ gameRouteSlug, ...filters });
  const serializedFilters = JSON.stringify({
    set: normalized.set,
    rarity: normalized.rarity,
    variant: normalized.variant,
    domain: normalized.domain,
    type: normalized.type,
    franchise: normalized.franchise,
    query: normalized.query,
  });
  return unstable_cache(
    async () => {
      const parsedFilters = JSON.parse(serializedFilters) as PublicCatalogFilters;
      return loadPublicCatalogPage({
        gameRouteSlug: normalized.gameRouteSlug,
        ...parsedFilters,
        limit: PUBLIC_CATALOG_PAGE_SIZE,
      });
    },
    ["public-catalog-initial-v1", normalized.gameRouteSlug, serializedFilters],
    {
      revalidate: 3600,
      tags: ["public-catalog", `public-catalog:${normalized.gameRouteSlug}`],
    },
  )();
}
