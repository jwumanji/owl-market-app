import { createCachedServiceClient } from "@/lib/supabase-server";
import {
  catalogCardCost,
  catalogCardDomains,
  catalogCardType,
} from "@/lib/catalog-card-fields";
import { withOnePiecePayloadFallbacks } from "@/lib/game-payload";
import {
  allowsPrivateGamePreview,
  gameResponsePayload,
  resolveGameScope,
  type GameScope,
} from "@/lib/game-scope";
import { ONE_PIECE_DB_SLUG } from "@/lib/games/one-piece";
import { representativeSealedImageBySet, tcgPlayerProductImageUrl } from "@/lib/market-sealed";
import { cachedPublicData, CATALOG_DATA_TTL_SECONDS, publicDataCacheKey } from "@/lib/public-data-cache";
import { firstRelation } from "@/lib/supabase-relations";
import { buildDistributionSetCodeIndex, distributionSetCode } from "@/lib/set-membership";
import { isMissingPostgrestRpcError } from "@/lib/supabase-rpc-errors";
import type { CatalogSetCard, SetIndexHistoryPoint } from "./sets-data";
import {
  PROMO_COLLECTION_CATALOG,
  promoCollectionSets,
  type PromoProductMarket,
} from "./promo-collections";
import { classifySetType } from "./set-taxonomy";

const APPROVED_IMAGE_ASSET_STATUSES = new Set([
  "approved",
  "cleared",
  "licensed",
  "ok",
  "owned",
  "permitted",
  "public_domain",
  "tcgplayer_images_approved",
]);

function gameAllowsTcgPlayerCardImages(metadata: Record<string, unknown> | null | undefined) {
  const assetStatus = typeof metadata?.asset_status === "string"
    ? metadata.asset_status.trim().toLowerCase()
    : "";
  const launchGate = typeof metadata?.public_launch_gate === "string"
    ? metadata.public_launch_gate.trim().toLowerCase()
    : "";
  return APPROVED_IMAGE_ASSET_STATUSES.has(assetStatus) || launchGate === "tcgplayer_images_only";
}

// ---------------------------------------------------------------------------
// loadSets() — groups cards by cards.set_id so each physical printing belongs
// to the product that distributed it. printed_set_code remains origin-lineage
// metadata only. Returns SetData[] consumed by /sets and /sets/[slug].
// ---------------------------------------------------------------------------

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

const RARITY_LABELS: Record<string, string> = {
  MR: "MANGA RARE",
  GMR: "GOLDEN MR",
  SAR: "SAR",
  SP: "SPECIAL RARE",
  SEC: "SECRET RARE",
  TR: "TREAS. RARE",
  AA: "ALT ART",
  SR: "SUPER RARE",
  L: "LEADER",
  R: "RARE",
  UC: "UNCOMMON",
  C: "COMMON",
};

const RARITY_EMOJI: Record<string, string> = {
  MR: "☠",
  GMR: "👑",
  SAR: "✨",
  SP: "🔥",
  SEC: "🔴",
  TR: "🏴",
  AA: "🎴",
  SR: "🌊",
  L: "⚔",
  R: "💎",
  UC: "🔹",
  C: "⚪",
};

function formatVolume(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function formatPrice(v: number): string {
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function formatChg(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function normalizeCode(code: string): string {
  // Roll N (judge promos, ~6 cards) into P (promo bin) per Phase 1 decision.
  return code === "N" ? "P" : code;
}

const DEFAULT_COLOR = "#4F8EF7";
const TYPE_COLOR: Record<string, string> = {
  op: "#E8A020",
  eb: "#9B72FF",
  prb: "#00D68F",
  st: "#4F8EF7",
  promo: "#F472B6",
};

export type LoadedSets = {
  sets: Array<Record<string, unknown>>;
  extraSets: Array<Record<string, unknown>>;
  game: ReturnType<typeof gameResponsePayload>;
  allowTcgPlayerCardImages: boolean;
};

const CATALOG_TYPE_COLOR: Record<string, string> = {
  main: "#4F8EF7",
  st: "#00D68F",
  promo: "#F472B6",
  special: "#9B72FF",
  organized: "#E8A020",
  judge: "#9B72FF",
};
const SET_DETAIL_CARD_LIMIT = 1000;
const SET_INDEX_TOP_CARD_LIMIT = 5;

async function loadPromoProductMarkets(
  supabase: ReturnType<typeof createCachedServiceClient>,
  gameId: string
) {
  const productIds = PROMO_COLLECTION_CATALOG.flatMap((entry) =>
    entry.tcgplayer ? [String(entry.tcgplayer.productId)] : []
  );
  const marketByProductId = new Map<number, PromoProductMarket>();
  if (productIds.length === 0) return marketByProductId;

  const { data, error } = await supabase
    .from("sealed_products")
    .select("tcg_product_id, tcg_price, market_avg, chg_1d, chg_7d, chg_30d, ath, atl, price_updated_at, last_synced_at")
    .eq("game_id", gameId)
    .eq("is_active", true)
    .in("tcg_product_id", productIds);

  if (error) throw new Error(`Promo sealed pricing lookup failed: ${error.message}`);

  for (const row of data ?? []) {
    const productId = Number(row.tcg_product_id);
    if (!Number.isFinite(productId)) continue;
    const price = Number(row.market_avg ?? row.tcg_price);
    marketByProductId.set(productId, {
      price: Number.isFinite(price) && price > 0 ? price : null,
      chg1d: row.chg_1d == null ? null : Number(row.chg_1d),
      chg7d: row.chg_7d == null ? null : Number(row.chg_7d),
      chg30d: row.chg_30d == null ? null : Number(row.chg_30d),
      ath: row.ath == null ? null : Number(row.ath),
      atl: row.atl == null ? null : Number(row.atl),
      updatedAt: row.price_updated_at ?? row.last_synced_at ?? null,
    });
  }

  return marketByProductId;
}

type SetSnapshotRow = {
  entity_key: string;
  snapshot_date: string;
  index_value: number | string | null;
  card_count: number | null;
  priced_count: number | null;
};

async function fetchSetSnapshotHistory(
  supabase: ReturnType<typeof createCachedServiceClient>,
  gameId: string
): Promise<Map<string, SetIndexHistoryPoint[]>> {
  const { data, error } = await supabase
    .from("market_index_snapshots")
    .select("entity_key, snapshot_date, index_value, card_count, priced_count")
    .eq("game_id", gameId)
    .eq("entity_type", "set")
    .eq("region", "en")
    .order("snapshot_date", { ascending: true });

  // History enriches the index, but a missing/partially deployed snapshot
  // migration should not make the catalog itself unavailable.
  if (error) return new Map();

  const historyByKey = new Map<string, SetIndexHistoryPoint[]>();
  for (const row of (data ?? []) as unknown as SetSnapshotRow[]) {
    const value = Number(row.index_value);
    if (!row.entity_key || !row.snapshot_date || !Number.isFinite(value)) continue;
    const key = row.entity_key.trim().toUpperCase();
    const history = historyByKey.get(key) ?? [];
    history.push({
      date: row.snapshot_date,
      value,
      cardCount: Math.max(0, row.card_count ?? 0),
      pricedCount: Math.max(0, row.priced_count ?? 0),
    });
    historyByKey.set(key, history);
  }
  return historyByKey;
}

type CatalogCardRow = {
  id: string;
  set_id: string | null;
  card_image_id: string | null;
  card_number: string | null;
  name: string;
  rarity: string | null;
  variant_label: string | null;
  card_type: string | null;
  color: string[] | string | null;
  cost: number | string | null;
  types: string[] | string | null;
  image_url: string | null;
  image_url_small: string | null;
  tcg_product_id: string | null;
  game_payload: Record<string, unknown> | null;
};

function catalogCardImage(row: CatalogCardRow, allowTcgPlayerImages: boolean) {
  return row.image_url_small
    ?? row.image_url
    ?? (allowTcgPlayerImages ? tcgPlayerProductImageUrl(row.tcg_product_id) : null);
}

function toCatalogSetCard(row: CatalogCardRow, allowTcgPlayerImages = false): CatalogSetCard {
  return {
    id: row.id,
    cardImageId: row.card_image_id,
    number: row.card_number,
    name: row.name,
    rarity: row.rarity,
    variant: row.variant_label,
    type: catalogCardType(row),
    cost: catalogCardCost(row),
    domains: catalogCardDomains(row),
    img: catalogCardImage(row, allowTcgPlayerImages),
  };
}

function classifyCatalogType(code: string | null | undefined, setTypeCode: string | null | undefined) {
  const type = (setTypeCode ?? "").toUpperCase();
  if (type === "MAIN_SET" || type === "EXPANSION") return "main";
  if (type === "PROVING_GROUNDS") return "st";
  if (type === "QUEST") return "special";
  if (type === "ORGANIZED_PLAY_PROMO") return "organized";
  if (type === "JUDGE_PROMO") return "judge";
  if (type === "PROMO") return "promo";

  const setCode = (code ?? "").toUpperCase();
  if (["OGN", "SFD", "UNL"].includes(setCode)) return "main";
  if (setCode === "OGS") return "st";
  if (setCode === "OPP") return "organized";
  if (setCode === "JDG") return "judge";
  return "promo";
}

async function loadCatalogSets(
  supabase: ReturnType<typeof createCachedServiceClient>,
  game: GameScope,
  options: { includeCatalogCards?: boolean; includeTopCards?: boolean } = {}
): Promise<LoadedSets> {
  const { data: setRows, error: setsErr } = await supabase
    .from("sets")
    .select("id, slug, code, name, year, color, card_count, set_type_id")
    .eq("game_id", game.id)
    .order("code");

  if (setsErr) throw new Error(setsErr.message);

  const { data: setTypeRows, error: setTypeErr } = await supabase
    .from("game_set_types")
    .select("id, code, name")
    .eq("game_id", game.id);

  if (setTypeErr) throw new Error(setTypeErr.message);

  const setTypeById = new Map(
    ((setTypeRows ?? []) as Array<{ id: string; code: string | null; name: string | null }>).map((row) => [row.id, row])
  );

  const normalizedSetRows = (setRows ?? []) as Array<{
    id: string;
    slug: string;
    code: string | null;
    name: string;
    year: number | null;
    color: string | null;
    card_count: number | null;
    set_type_id: string | null;
  }>;
  const setIds = normalizedSetRows.map((set) => set.id);
  const allowTcgPlayerImages = false;
  const snapshotHistoryPromise = fetchSetSnapshotHistory(supabase, game.id);
  const cardsBySetId = new Map<string, CatalogSetCard[]>();
  const pricedCardsBySetId = new Map<string, CardCore[]>();
  const totalRowsBySetId = new Map<string, number>();
  const uniqueCardKeysBySetId = new Map<string, Set<string>>();
  const representativeImageBySetId = new Map<string, string>();

  if (setIds.length > 0) {
    const pageSize = 1000;
    let from = 0;

    while (true) {
      const { data: cardRows, error: cardsErr } = await supabase
        .from("cards")
        .select(`
          id,
          set_id,
          card_image_id,
          card_number,
          name,
          rarity,
          variant_label,
          card_type,
          color,
          cost,
          types,
          image_url,
          image_url_small,
          tcg_product_id,
          game_payload,
          price_stats!price_stats_card_game_fk (
            market_avg,
            tcg_market,
            chg_1d,
            chg_7d,
            chg_30d,
            volume_7d,
            ath,
            atl
          )
        `)
        .eq("game_id", game.id)
        .eq("region", "en")
        .in("set_id", setIds)
        .order("set_id")
        .order("card_number")
        .order("id")
        .range(from, from + pageSize - 1);

      if (cardsErr) throw new Error(cardsErr.message);
      if (!cardRows || cardRows.length === 0) break;

      for (const cardRow of cardRows as unknown as CatalogCardRow[]) {
        if (!cardRow.set_id) continue;

        totalRowsBySetId.set(cardRow.set_id, (totalRowsBySetId.get(cardRow.set_id) ?? 0) + 1);
        const uniqueKeys = uniqueCardKeysBySetId.get(cardRow.set_id) ?? new Set<string>();
        uniqueKeys.add(cardRow.card_number?.trim().toUpperCase() || cardRow.card_image_id || cardRow.id);
        uniqueCardKeysBySetId.set(cardRow.set_id, uniqueKeys);

        const approvedImage = catalogCardImage(cardRow, allowTcgPlayerImages);
        if (approvedImage && !representativeImageBySetId.has(cardRow.set_id)) {
          representativeImageBySetId.set(cardRow.set_id, approvedImage);
        }

        if (options.includeCatalogCards) {
          const cards = cardsBySetId.get(cardRow.set_id) ?? [];
          if (cards.length < SET_DETAIL_CARD_LIMIT) {
            cards.push(toCatalogSetCard(cardRow, allowTcgPlayerImages));
            cardsBySetId.set(cardRow.set_id, cards);
          }
        }

        const core = toCardCore(cardRow as unknown as Record<string, unknown>);
        if (core) {
          const pricedCards = pricedCardsBySetId.get(cardRow.set_id) ?? [];
          pricedCards.push(core);
          pricedCardsBySetId.set(cardRow.set_id, pricedCards);
        }
      }

      if (cardRows.length < pageSize) break;
      from += pageSize;
    }
  }

  const topCardsBySetId = new Map<string, CardCore[]>();
  const allTopCardIds: string[] = [];
  for (const [setId, cards] of pricedCardsBySetId) {
    const topCards = chaseDedupeTop(cards);
    topCardsBySetId.set(setId, topCards);
    allTopCardIds.push(...topCards.map((card) => card.id));
  }
  const historyMap = await fetchSparkHistoryMap(supabase, game.id, allTopCardIds);
  const snapshotHistoryByKey = await snapshotHistoryPromise;

  const sets = normalizedSetRows.map((set) => {
    const setType = set.set_type_id ? setTypeById.get(set.set_type_id) : null;
    const type = classifyCatalogType(set.code, setType?.code);
    const color = set.color || CATALOG_TYPE_COLOR[type] || DEFAULT_COLOR;
    const pricedCards = pricedCardsBySetId.get(set.id) ?? [];
    const importedCardCount = totalRowsBySetId.get(set.id) ?? 0;
    const totalCards = Math.max(set.card_count ?? 0, importedCardCount);
    const uniqueCards = uniqueCardKeysBySetId.get(set.id)?.size ?? set.card_count ?? importedCardCount;
    const top = topCardsBySetId.get(set.id) ?? [];
    const history = snapshotHistoryByKey.get(set.id.toUpperCase()) ?? [];

    let totalValue = 0;
    let weightedChg1d = 0;
    let weightedChg7d = 0;
    let weightedChg30d = 0;
    let chg1dWeight = 0;
    let chg7dWeight = 0;
    let chg30dWeight = 0;
    let totalVolume = 0;
    let totalAth = 0;
    let totalAtl = 0;

    for (const card of pricedCards) {
      totalValue += card.ps.tcg_market;
      if (card.ps.chg_1d != null) {
        weightedChg1d += card.ps.tcg_market * card.ps.chg_1d;
        chg1dWeight += card.ps.tcg_market;
      }
      if (card.ps.chg_7d != null) {
        weightedChg7d += card.ps.tcg_market * card.ps.chg_7d;
        chg7dWeight += card.ps.tcg_market;
      }
      if (card.ps.chg_30d != null) {
        weightedChg30d += card.ps.tcg_market * card.ps.chg_30d;
        chg30dWeight += card.ps.tcg_market;
      }
      totalVolume += (card.ps.volume_7d ?? 0) * card.ps.tcg_market;
      totalAth += card.ps.ath || card.ps.tcg_market;
      totalAtl += card.ps.atl || card.ps.tcg_market;
    }

    const price = +totalValue.toFixed(2);
    const chg1d = chg1dWeight > 0 ? +(weightedChg1d / chg1dWeight).toFixed(1) : null;
    const chg7d = chg7dWeight > 0 ? +(weightedChg7d / chg7dWeight).toFixed(1) : null;
    const chg30d = chg30dWeight > 0 ? +(weightedChg30d / chg30dWeight).toFixed(1) : null;
    const chgMax = totalAtl > 0 ? +(((totalValue - totalAtl) / totalAtl) * 100).toFixed(1) : 0;
    const hasPricing = pricedCards.length > 0;
    const composedTopCards = composeTopCards(top, historyMap, allowTcgPlayerImages);
    const representativeImage = composedTopCards.find((card) => card.img)?.img
      ?? representativeImageBySetId.get(set.id)
      ?? null;

    return {
      slug: set.slug,
      code: set.code ?? set.slug,
      name: set.name,
      year: set.year,
      type,
      color,
      colorD: hexToRgba(color, 0.14),
      colorBd: hexToRgba(color, 0.3),
      price,
      chg7d,
      chg1d,
      chg30d,
      chgMax,
      cards: pricedCards.length,
      cardsTotal: totalCards,
      uniqueCards,
      printings: totalCards,
      pricedPrintings: pricedCards.length,
      volume: totalVolume > 0 ? formatVolume(totalVolume) : "— no data",
      ath: hasPricing ? formatPrice(totalAth) : "—",
      atl: hasPricing ? formatPrice(totalAtl) : "—",
      up: (chg7d ?? chg30d ?? 0) >= 0,
      spark: history.length >= 2 ? history.map((point) => point.value) : composeSetSpark(top, historyMap),
      perf: {
        h1: formatChg(0),
        h24: formatChg(chg1d),
        d7: formatChg(chg7d),
        m1: formatChg(chg30d),
        y1: formatChg(chgMax),
        max: formatChg(chgMax),
      },
      perfUp: [true, (chg1d ?? 0) >= 0, (chg7d ?? 0) >= 0, (chg30d ?? 0) >= 0, chgMax >= 0, chgMax >= 0],
      topCards: options.includeTopCards ? composedTopCards : [],
      catalogCards: cardsBySetId.get(set.id) ?? [],
      representativeImage,
      representativeImageKind: "card" as const,
      history,
      comingSoon: totalCards === 0,
      pricingStatus: hasPricing ? "priced" : "catalog_only",
      sourceKind: "indexed_release" as const,
    };
  });

  sets.sort((a, b) => b.price - a.price || String(a.code).localeCompare(String(b.code)));

  return {
    sets,
    extraSets: [],
    game: gameResponsePayload(game),
    allowTcgPlayerCardImages: allowTcgPlayerImages,
  };
}

type CardCore = {
  id: string;
  name: string;
  card_number: string | null;
  card_image_id: string | null;
  tcg_product_id: string | null;
  rarity: string;
  variant_label: string | null;
  image_url: string | null;
  image_url_small: string | null;
  ps: {
    market_avg: number;
    tcg_market: number;
    chg_1d: number | null;
    chg_7d: number | null;
    chg_30d: number | null;
    volume_7d: number;
    ath: number;
    atl: number;
  };
};

type PublicSetSummaryRow = {
  set_id: string;
  set_slug: string;
  set_code: string;
  set_name: string;
  set_year: number | null;
  set_color: string | null;
  card_count: number | string | null;
  priced_count: number | string | null;
  index_value: number | string | null;
  chg_1d: number | string | null;
  chg_7d: number | string | null;
  chg_30d: number | string | null;
  volume_7d_value: number | string | null;
  ath_value: number | string | null;
  atl_value: number | string | null;
  top_cards: unknown;
};

function numericValue(value: unknown, fallback = 0) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNumericValue(value: unknown) {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function setSummaryTopCards(value: unknown): CardCore[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((candidate): CardCore[] => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const card = candidate as Record<string, unknown>;
    if (typeof card.id !== "string" || typeof card.name !== "string") return [];

    return [{
      id: card.id,
      name: card.name,
      card_number: typeof card.card_number === "string" ? card.card_number : null,
      card_image_id: typeof card.card_image_id === "string" ? card.card_image_id : null,
      tcg_product_id: typeof card.tcg_product_id === "string" ? card.tcg_product_id : null,
      rarity: typeof card.rarity === "string" ? card.rarity : "",
      variant_label: typeof card.variant_label === "string" ? card.variant_label : null,
      image_url: typeof card.image_url === "string" ? card.image_url : null,
      image_url_small: typeof card.image_url_small === "string" ? card.image_url_small : null,
      ps: {
        market_avg: numericValue(card.market_avg),
        tcg_market: numericValue(card.tcg_market),
        chg_1d: nullableNumericValue(card.chg_1d),
        chg_7d: nullableNumericValue(card.chg_7d),
        chg_30d: nullableNumericValue(card.chg_30d),
        volume_7d: numericValue(card.volume_7d),
        ath: numericValue(card.ath),
        atl: numericValue(card.atl),
      },
    }];
  });
}

function toCardCore(cardRow: Record<string, unknown>): CardCore | null {
  const card = withOnePiecePayloadFallbacks(cardRow);
  const ps = firstRelation(card.price_stats as Record<string, number> | Record<string, number>[] | null);
  if (!ps || !ps.tcg_market) return null;

  return {
    id: card.id as string,
    name: card.name as string,
    card_number: (card.card_number as string | null) ?? null,
    card_image_id: (card.card_image_id as string | null) ?? null,
    tcg_product_id: (card.tcg_product_id as string | null) ?? null,
    rarity: (card.rarity as string) ?? "",
    variant_label: (card.variant_label as string | null) ?? null,
    image_url: (card.image_url as string | null) ?? null,
    image_url_small: (card.image_url_small as string | null) ?? null,
    ps: {
      market_avg: ps.market_avg ?? ps.tcg_market ?? 0,
      tcg_market: ps.tcg_market ?? 0,
      chg_1d: ps.chg_1d ?? null,
      chg_7d: ps.chg_7d ?? null,
      chg_30d: ps.chg_30d ?? null,
      volume_7d: ps.volume_7d ?? 0,
      ath: ps.ath ?? 0,
      atl: ps.atl ?? 0,
    },
  };
}

// Top-card selection: per card number keep the chase-ranked variant, then the
// SET_INDEX_TOP_CARD_LIMIT most valuable.
const CHASE_RANK: Record<string, number> = {
  MR: 0, GMR: 0, SAR: 1, SP: 2, AA: 3, TR: 4, SEC: 5, SR: 6, L: 7, R: 8,
};
const rankOf = (r: string) => CHASE_RANK[r] ?? 99;

function chaseDedupeTop(cards: CardCore[]): CardCore[] {
  const byNum = new Map<string, CardCore>();
  for (const c of cards) {
    const key = c.card_number ?? `id:${c.id}`;
    const cur = byNum.get(key);
    if (!cur) { byNum.set(key, c); continue; }
    const a = rankOf(cur.rarity);
    const b = rankOf(c.rarity);
    if (b < a) byNum.set(key, c);
    else if (b === a && c.ps.tcg_market > cur.ps.tcg_market) byNum.set(key, c);
  }
  return Array.from(byNum.values())
    .sort((a, b) => b.ps.tcg_market - a.ps.tcg_market)
    .slice(0, SET_INDEX_TOP_CARD_LIMIT);
}

type OnePieceFallbackSetMeta = {
  id: string;
  slug: string;
  code: string | null;
  name: string;
  year: number | null;
  color: string | null;
};

/**
 * Compatibility path for an application-first rollout. It is deliberately
 * reachable only when PostgREST says the new aggregation RPC is missing; all
 * other requests keep the one-row-per-set database path.
 */
async function loadOnePieceSetSummariesFallback(
  supabase: ReturnType<typeof createCachedServiceClient>,
  gameId: string
): Promise<PublicSetSummaryRow[]> {
  const { data: allSets, error: setsError } = await supabase
    .from("sets")
    .select("id, slug, code, name, year, color")
    .eq("game_id", gameId)
    .order("code");

  if (setsError) throw new Error(setsError.message);

  const setRows = (allSets ?? []) as unknown as OnePieceFallbackSetMeta[];
  const distributionCodeBySetId = buildDistributionSetCodeIndex(setRows);
  const dimensionsByCode = new Map<
    string,
    OnePieceFallbackSetMeta & { originalCode: string; normalizedCode: string }
  >();

  for (const set of setRows) {
    const originalCode = set.code?.trim().toUpperCase() ?? "";
    if (!originalCode) continue;
    const normalizedCode = normalizeCode(originalCode);
    const current = dimensionsByCode.get(normalizedCode);
    const prefersCanonicalCode = originalCode === normalizedCode
      && current?.originalCode !== current?.normalizedCode;
    if (!current || prefersCanonicalCode) {
      dimensionsByCode.set(normalizedCode, {
        ...set,
        originalCode,
        normalizedCode,
      });
    }
  }

  const cardsByCode = new Map<string, CardCore[]>();
  const totalRowsByCode = new Map<string, number>();
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data: batch, error: cardsError } = await supabase
      .from("cards")
      .select(`
        id,
        set_id,
        game_payload,
        name,
        card_number,
        card_image_id,
        rarity,
        variant_label,
        image_url,
        image_url_small,
        price_stats!price_stats_card_game_fk (
          market_avg,
          tcg_market,
          chg_1d,
          chg_7d,
          chg_30d,
          volume_7d,
          ath,
          atl
        )
      `)
      .eq("game_id", gameId)
      .eq("region", "en")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (cardsError) throw new Error(cardsError.message);
    if (!batch || batch.length === 0) break;

    for (const cardRow of batch as unknown as Record<string, unknown>[]) {
      const distributionCode = distributionSetCode(
        { set_id: (cardRow.set_id as string | null) ?? null },
        distributionCodeBySetId
      );
      if (!distributionCode) continue;

      const code = normalizeCode(distributionCode);
      totalRowsByCode.set(code, (totalRowsByCode.get(code) ?? 0) + 1);
      const core = toCardCore(cardRow);
      if (!core) continue;
      const cards = cardsByCode.get(code) ?? [];
      cards.push(core);
      cardsByCode.set(code, cards);
    }

    if (batch.length < pageSize) break;
  }

  return [...dimensionsByCode.values()]
    .map((set): PublicSetSummaryRow => {
      const cards = cardsByCode.get(set.normalizedCode) ?? [];
      let indexValue = 0;
      let weightedChg1d = 0;
      let weightedChg7d = 0;
      let weightedChg30d = 0;
      let chg1dWeight = 0;
      let chg7dWeight = 0;
      let chg30dWeight = 0;
      let volume7dValue = 0;
      let athValue = 0;
      let atlValue = 0;

      for (const card of cards) {
        const price = card.ps.tcg_market;
        indexValue += price;
        if (card.ps.chg_1d != null) {
          weightedChg1d += price * card.ps.chg_1d;
          chg1dWeight += price;
        }
        if (card.ps.chg_7d != null) {
          weightedChg7d += price * card.ps.chg_7d;
          chg7dWeight += price;
        }
        if (card.ps.chg_30d != null) {
          weightedChg30d += price * card.ps.chg_30d;
          chg30dWeight += price;
        }
        volume7dValue += card.ps.volume_7d * price;
        athValue += card.ps.ath || price;
        atlValue += card.ps.atl || price;
      }

      return {
        set_id: set.id,
        set_slug: set.slug,
        set_code: set.normalizedCode,
        set_name: set.name,
        set_year: set.year,
        set_color: set.color,
        card_count: totalRowsByCode.get(set.normalizedCode) ?? 0,
        priced_count: cards.length,
        index_value: indexValue,
        chg_1d: chg1dWeight > 0 ? weightedChg1d / chg1dWeight : null,
        chg_7d: chg7dWeight > 0 ? weightedChg7d / chg7dWeight : null,
        chg_30d: chg30dWeight > 0 ? weightedChg30d / chg30dWeight : null,
        volume_7d_value: volume7dValue,
        ath_value: athValue,
        atl_value: atlValue,
        top_cards: chaseDedupeTop(cards).map((card) => ({
          id: card.id,
          name: card.name,
          card_number: card.card_number,
          card_image_id: card.card_image_id,
          rarity: card.rarity,
          variant_label: card.variant_label,
          image_url: card.image_url,
          image_url_small: card.image_url_small,
          market_avg: card.ps.market_avg,
          tcg_market: card.ps.tcg_market,
          chg_1d: card.ps.chg_1d,
          chg_7d: card.ps.chg_7d,
          chg_30d: card.ps.chg_30d,
          volume_7d: card.ps.volume_7d,
          ath: card.ps.ath,
          atl: card.ps.atl,
        })),
      };
    })
    .sort((left, right) =>
      numericValue(right.index_value) - numericValue(left.index_value)
      || left.set_code.localeCompare(right.set_code)
    );
}

// True 7-day window so the "7D Trend" column actually shows 7 days, not the
// last 13 records (which can drift longer/shorter than a week depending on
// sync cadence).
const SPARK_DAYS = 7;

async function fetchSparkHistoryMap(
  supabase: ReturnType<typeof createCachedServiceClient>,
  gameId: string,
  cardIds: string[]
): Promise<Record<string, number[]>> {
  const historyMap: Record<string, number[]> = {};
  if (cardIds.length === 0) return historyMap;

  const sinceIso = new Date(Date.now() - SPARK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const chunkSize = 200;
  const chunks: string[][] = [];
  for (let i = 0; i < cardIds.length; i += chunkSize) {
    chunks.push(cardIds.slice(i, i + chunkSize));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from("price_history")
        .select("card_id, tcg_market, recorded_at")
        .eq("game_id", gameId)
        .in("card_id", chunk)
        .gte("recorded_at", sinceIso)
        .order("recorded_at", { ascending: true })
    )
  );

  for (const { data: history } of results) {
    for (const row of history ?? []) {
      if (!historyMap[row.card_id]) historyMap[row.card_id] = [];
      historyMap[row.card_id].push(row.tcg_market ?? 0);
    }
  }

  return historyMap;
}

function composeSetSpark(top: CardCore[], historyMap: Record<string, number[]>): number[] {
  let spark: number[] = [];
  if (top.length > 0) {
    const sparklines = top.map((c) => historyMap[c.id] ?? [c.ps.tcg_market]);
    const maxLen = Math.max(...sparklines.map((s) => s.length));
    if (maxLen > 1) {
      spark = Array(maxLen).fill(0);
      for (const sl of sparklines) {
        const padded = Array(maxLen - sl.length).fill(sl[0] ?? 0).concat(sl);
        for (let j = 0; j < maxLen; j++) spark[j] += padded[j];
      }
      const mn = Math.min(...spark);
      const mx = Math.max(...spark);
      const rng = mx - mn || 1;
      spark = spark.map((v) => +((((v - mn) / rng) * 20)).toFixed(1));
    }
  }
  if (spark.length < 2) spark = [10, 10];
  return spark;
}

function composeTopCards(
  top: CardCore[],
  historyMap: Record<string, number[]>,
  allowTcgPlayerImages = false
) {
  return top.map((c) => {
    const cardSpark = historyMap[c.id] ?? [c.ps.tcg_market, c.ps.tcg_market];
    const cmn = Math.min(...cardSpark);
    const cmx = Math.max(...cardSpark);
    const crng = cmx - cmn || 1;
    const normSpark = cardSpark.map((v) => +((((v - cmn) / crng) * 20)).toFixed(1));
    return {
      id: c.id,
      card_image_id: c.card_image_id ?? c.card_number ?? c.id,
      img: c.image_url_small
        ?? c.image_url
        ?? (allowTcgPlayerImages ? tcgPlayerProductImageUrl(c.tcg_product_id) : null),
      e: RARITY_EMOJI[c.rarity] ?? "🎴",
      n: c.name ?? "Unknown",
      rb: `rb-${(c.rarity ?? "r").toLowerCase()}`,
      rl: RARITY_LABELS[c.rarity] ?? c.rarity ?? "RARE",
      tcg: +c.ps.tcg_market.toFixed(2),
      avg: +c.ps.market_avg.toFixed(2),
      d1: c.ps.chg_1d,
      d7: c.ps.chg_7d,
      d30: c.ps.chg_30d,
      sp: normSpark.length >= 2 ? normSpark : [10, 10],
    };
  });
}

async function loadSetsUncached(options: {
  game?: string | null;
  publicOnly?: boolean;
  includeCatalogCards?: boolean;
  includeTopCards?: boolean;
} = {}): Promise<LoadedSets> {
  const supabase = createCachedServiceClient();
  const gameResult = await resolveGameScope(supabase, options.game, {
    defaultToOnePiece: true,
    publicOnly: options.publicOnly ?? !allowsPrivateGamePreview(),
  });

  if (gameResult.error) {
    throw new Error(gameResult.error.message);
  }
  const game: GameScope = gameResult.game;

  if (game.slug !== ONE_PIECE_DB_SLUG) {
    return loadCatalogSets(supabase, game, {
      includeCatalogCards: options.includeCatalogCards,
      includeTopCards: options.includeTopCards,
    });
  }

  const [summaryResult, sealedProductsResult, promoProductMarkets] = await Promise.all([
    supabase.rpc("get_public_one_piece_set_summaries", { p_game_id: game.id }),
    supabase
      .from("sealed_products")
      .select("set_id, product_type, market_avg, image_url, tcg_product_id")
      .eq("game_id", game.id)
      .not("set_id", "is", null)
      .limit(1000),
    loadPromoProductMarkets(supabase, game.id),
  ]);

  if (sealedProductsResult.error) throw new Error(sealedProductsResult.error.message);

  let summaryRows: PublicSetSummaryRow[];
  if (summaryResult.error) {
    if (!isMissingPostgrestRpcError(
      summaryResult.error,
      "get_public_one_piece_set_summaries"
    )) {
      throw new Error(`Set summary lookup failed: ${summaryResult.error.message}`);
    }
    summaryRows = await loadOnePieceSetSummariesFallback(supabase, game.id);
  } else {
    summaryRows = (summaryResult.data ?? []) as unknown as PublicSetSummaryRow[];
  }

  const sealedImageBySetId = representativeSealedImageBySet((sealedProductsResult.data ?? []) as Array<{
    set_id: string | null;
    product_type: string | null;
    market_avg: number | null;
    image_url: string | null;
    tcg_product_id: string | null;
  }>);

  const topCardsByCode = new Map(
    summaryRows.map((row) => [row.set_code, setSummaryTopCards(row.top_cards)] as const)
  );
  const allTopIds = summaryRows.flatMap((row) =>
    (topCardsByCode.get(row.set_code) ?? []).map((card) => card.id)
  );
  const historyMap = await fetchSparkHistoryMap(supabase, game.id, allTopIds);

  const sets: Array<Record<string, unknown>> = summaryRows.map((row) => {
    const code = normalizeCode(row.set_code);
    const type = classifySetType(code);
    const color = row.set_color || TYPE_COLOR[type] || DEFAULT_COLOR;
    const totalValue = numericValue(row.index_value);
    const price = +totalValue.toFixed(2);
    const chg1d = nullableNumericValue(row.chg_1d);
    const chg7d = nullableNumericValue(row.chg_7d);
    const chg30d = nullableNumericValue(row.chg_30d);
    const totalAtl = numericValue(row.atl_value);
    const chgMax = totalAtl > 0 ? +(((totalValue - totalAtl) / totalAtl) * 100).toFixed(1) : 0;
    const top = topCardsByCode.get(row.set_code) ?? [];
    // The current One Piece snapshot series is grouped by printed_set_code,
    // while this optimized index is grouped by physical distribution set_id.
    // Keep history pending until a compatible snapshot series exists.
    const history: SetIndexHistoryPoint[] = [];
    const spark = history.length >= 2 ? history.map((point) => point.value) : composeSetSpark(top, historyMap);
    const totalRows = numericValue(row.card_count);
    const pricedRows = numericValue(row.priced_count);
    const composedTopCards = composeTopCards(top, historyMap);
    const sealedImage = sealedImageBySetId.get(row.set_id) ?? null;
    const representativeCardImage = composedTopCards.find((card) => card.img)?.img ?? null;
    const representativeImage = sealedImage ?? representativeCardImage;

    return {
      slug: row.set_slug,
      code,
      name: row.set_name,
      imageUrl: sealedImage,
      year: row.set_year,
      type,
      color,
      colorD: hexToRgba(color, 0.14),
      colorBd: hexToRgba(color, 0.3),
      price,
      chg7d,
      chg1d,
      chg30d,
      chgMax,
      cards: pricedRows,
      cardsTotal: totalRows,
      printings: totalRows,
      pricedPrintings: pricedRows,
      volume: numericValue(row.volume_7d_value) > 0
        ? formatVolume(numericValue(row.volume_7d_value))
        : "— no data",
      ath: formatPrice(numericValue(row.ath_value)),
      atl: formatPrice(totalAtl),
      up: (chg7d ?? chg30d ?? 0) >= 0,
      spark,
      perf: {
        h1: formatChg(0),
        h24: formatChg(chg1d),
        d7: formatChg(chg7d),
        m1: formatChg(chg30d),
        y1: formatChg(chgMax),
        max: formatChg(chgMax),
      },
      perfUp: [
        true,
        (chg1d ?? 0) >= 0,
        (chg7d ?? 0) >= 0,
        (chg30d ?? 0) >= 0,
        chgMax >= 0,
        chgMax >= 0,
      ],
      topCards: options.includeTopCards ? composedTopCards : [],
      representativeImage,
      representativeImageKind: sealedImage ? "product" : "card",
      history,
      comingSoon: totalRows === 0,
      pricingStatus: pricedRows > 0 ? "priced" : "catalog_only",
      sourceKind: "indexed_release" as const,
    };
  });
  const extraSets: Array<Record<string, unknown>> = [];
  const existingSlugs = new Set(sets.map((set) => String(set.slug).toLowerCase()));
  const existingCodes = new Set(sets.map((set) => String(set.code).toUpperCase()));
  for (const promoSet of promoCollectionSets(promoProductMarkets)) {
    if (existingSlugs.has(promoSet.slug.toLowerCase()) || existingCodes.has(promoSet.code.toUpperCase())) continue;
    sets.push(promoSet as unknown as Record<string, unknown>);
  }

  sets.sort((a, b) => {
    const pv = (b.price as number) - (a.price as number);
    if (pv !== 0) return pv;
    return String(a.code).localeCompare(String(b.code));
  });

  return {
    sets,
    extraSets,
    game: gameResponsePayload(game),
    allowTcgPlayerCardImages: false,
  };
}

export async function loadSets(options: {
  game?: string | null;
  publicOnly?: boolean;
  includeCatalogCards?: boolean;
  includeTopCards?: boolean;
} = {}): Promise<LoadedSets> {
  const publicOnly = options.publicOnly ?? !allowsPrivateGamePreview();
  return cachedPublicData(
    publicDataCacheKey(
      "sets-loader-v5-summary-rpc",
      options.game ?? "default",
      publicOnly,
      Boolean(options.includeCatalogCards),
      Boolean(options.includeTopCards)
    ),
    () => loadSetsUncached({ ...options, publicOnly }),
    CATALOG_DATA_TTL_SECONDS
  );
}

// ---------------------------------------------------------------------------
// loadSetDetail() — one set's detail without the detail-specific full-catalog
// scan. The switcher chips and the target set's aggregates come from the SAME
// cached loadSets() entry the /sets index uses; only the target set's top /
// catalog cards are fetched scoped.
// ---------------------------------------------------------------------------

export type LoadedSetDetail = {
  set: Record<string, unknown> | null;
  allSets: Array<Record<string, unknown>>;
  game: ReturnType<typeof gameResponsePayload>;
};

async function enrichSetDetailUncached(
  setRow: Record<string, unknown>,
  game: ReturnType<typeof gameResponsePayload>,
  allowTcgPlayerImages: boolean
): Promise<Record<string, unknown>> {
  const supabase = createCachedServiceClient();

  const { data: setMeta, error: setMetaError } = await supabase
    .from("sets")
    .select("id")
    .eq("game_id", game.id)
    .eq("slug", String(setRow.slug))
    .limit(1)
    .maybeSingle();

  if (setMetaError) throw new Error(setMetaError.message);
  if (!setMeta) return setRow;

  if (game.slug !== ONE_PIECE_DB_SLUG) {
    // Non-One-Piece sets keep their full imported checklist alongside the
    // live top-card pricing. Cap the scoped response to a single large set so
    // an accidental provider mapping cannot make this page unbounded.
    const { data: cardRows, error: cardsErr } = await supabase
      .from("cards")
      .select(`
        id,
        set_id,
        card_image_id,
        card_number,
        name,
        rarity,
        variant_label,
        card_type,
        color,
        cost,
        types,
        image_url,
        image_url_small,
        tcg_product_id,
        game_payload,
        price_stats!price_stats_card_game_fk (
          market_avg,
          tcg_market,
          chg_1d,
          chg_7d,
          chg_30d,
          volume_7d,
          ath,
          atl
        )
      `)
      .eq("game_id", game.id)
      .eq("region", "en")
      .eq("set_id", setMeta.id)
      .order("card_number")
      .order("id")
      .limit(SET_DETAIL_CARD_LIMIT);

    if (cardsErr) throw new Error(cardsErr.message);

    const rows = (cardRows ?? []) as unknown as CatalogCardRow[];
    const pricedCards = rows
      .map((row) => toCardCore(row as unknown as Record<string, unknown>))
      .filter((core): core is CardCore => core !== null);
    const top = chaseDedupeTop(pricedCards);
    const historyMap = await fetchSparkHistoryMap(supabase, game.id, top.map((card) => card.id));

    return {
      ...setRow,
      catalogCards: rows.map((row) => toCatalogSetCard(row, allowTcgPlayerImages)),
      topCards: composeTopCards(top, historyMap, allowTcgPlayerImages),
    };
  }

  // One Piece: scope cards to the physical product that distributed them.
  const scopedCards: Record<string, unknown>[] = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data: batch, error: cardsErr } = await supabase
      .from("cards")
      .select(`
        id,
        set_id,
        game_payload,
        name,
        card_number,
        card_image_id,
        rarity,
        variant_label,
        image_url,
        image_url_small,
        price_stats!price_stats_card_game_fk (
          market_avg,
          tcg_market,
          chg_1d,
          chg_7d,
          chg_30d,
          volume_7d,
          ath,
          atl
        )
      `)
      .eq("game_id", game.id)
      .eq("region", "en")
      .eq("set_id", setMeta.id)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (cardsErr) throw new Error(cardsErr.message);
    if (!batch || batch.length === 0) break;
    scopedCards.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  const cores = scopedCards
    .map((row) => toCardCore(row))
    .filter((core): core is CardCore => core !== null);
  const top = chaseDedupeTop(cores);
  const historyMap = await fetchSparkHistoryMap(supabase, game.id, top.map((c) => c.id));

  return { ...setRow, topCards: composeTopCards(top, historyMap) };
}

export async function loadSetDetail(options: {
  slug: string;
  game?: string | null;
  publicOnly?: boolean;
}): Promise<LoadedSetDetail> {
  const publicOnly = options.publicOnly ?? !allowsPrivateGamePreview();
  const { sets, game, allowTcgPlayerCardImages } = await loadSets({ game: options.game, publicOnly });

  const slug = options.slug.toLowerCase();
  const setRow =
    sets.find(
      (s) => String(s.slug).toLowerCase() === slug || String(s.code).toLowerCase() === slug
    ) ?? null;

  if (!setRow) {
    return { set: null, allSets: sets, game };
  }

  const set = await cachedPublicData(
    publicDataCacheKey(
      "set-detail-cards-v3",
      options.game ?? "default",
      String(setRow.slug),
      publicOnly,
      allowTcgPlayerCardImages
    ),
    () => enrichSetDetailUncached(setRow, game, allowTcgPlayerCardImages),
    CATALOG_DATA_TTL_SECONDS
  );

  return { set, allSets: sets, game };
}
