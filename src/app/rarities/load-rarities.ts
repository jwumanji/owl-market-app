import { RARITY_META, type RarityData } from "./rarities-data";
import {
  gameResponsePayload,
  publicOnlyForCatalogPreview,
  resolveGameScope,
} from "@/lib/game-scope";
import { ONE_PIECE_DB_SLUG } from "@/lib/games/one-piece";
import { cachedPublicData, CATALOG_DATA_TTL_SECONDS, publicDataCacheKey } from "@/lib/public-data-cache";
import { loadPublicRaritySummaryRows, type PublicRaritySummaryRow } from "@/lib/public-page-summaries";
import { rankRarityCards } from "@/lib/rarity-ranking";
import { createCachedServiceClient } from "@/lib/supabase-server";

// The sync jobs refresh public_rarity_summaries after every catalog/price run.
// Public pages consume those bounded rows directly instead of rebuilding each
// index by transferring the full card catalog into Next.js.

export class RaritiesLoadError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RaritiesLoadError";
    this.status = status;
  }
}

export type LoadedRarities = {
  game: ReturnType<typeof gameResponsePayload>;
  rarities: RarityData[];
};

const CATALOG_RARITY_COLORS = [
  { color: "#4F8EF7", colorD: "rgba(79,142,247,0.14)", colorBd: "rgba(79,142,247,0.3)" },
  { color: "#00D68F", colorD: "rgba(0,214,143,0.14)", colorBd: "rgba(0,214,143,0.3)" },
  { color: "#E8A020", colorD: "rgba(232,160,32,0.18)", colorBd: "rgba(232,160,32,0.38)" },
  { color: "#9B72FF", colorD: "rgba(155,114,255,0.14)", colorBd: "rgba(155,114,255,0.3)" },
  { color: "#FF4560", colorD: "rgba(255,69,96,0.14)", colorBd: "rgba(255,69,96,0.3)" },
  { color: "#20C9B0", colorD: "rgba(32,201,176,0.18)", colorBd: "rgba(32,201,176,0.38)" },
];

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function numeric(value: number | string | null | undefined) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableNumeric(value: number | string | null | undefined) {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringValue(value: unknown, fallback = "") {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function summaryTopCards(value: unknown) {
  if (!Array.isArray(value)) return [];

  return rankRarityCards(value
    .filter((card): card is Record<string, unknown> => card != null && typeof card === "object" && !Array.isArray(card))
    .map((card) => ({
      cardId: stringValue(card.cardId),
      name: stringValue(card.name),
      set: stringValue(card.set),
      rarity: stringValue(card.rarity),
      tcg: numeric(card.tcg as number | string | null | undefined),
      avg: numeric(card.avg as number | string | null | undefined),
      chg1d: nullableNumeric(card.chg1d as number | string | null | undefined),
      chg7d: nullableNumeric(card.chg7d as number | string | null | undefined),
      chg30d: nullableNumeric(card.chg30d as number | string | null | undefined),
      spark: Array.isArray(card.spark)
        ? card.spark.map((point) => numeric(point as number | string | null | undefined))
        : [0, 0],
      cardImageId: stringValue(card.cardImageId),
      imageSmall: typeof card.imageSmall === "string" ? card.imageSmall : null,
      imagePreview: typeof card.imagePreview === "string" ? card.imagePreview : null,
    })));
}

function mapOnePieceRaritySummary(row: PublicRaritySummaryRow) {
  const code = row.rarity_code.toUpperCase();
  const meta = RARITY_META[code];
  if (!meta) return null;
  const indexValue = numeric(row.index_value);
  const pricedCount = row.priced_count ?? 0;
  const chg7d = nullableNumeric(row.chg_7d);

  return {
    slug: code.toLowerCase(),
    name: meta.name,
    code,
    subtitle: meta.subtitle,
    color: meta.color,
    colorD: meta.colorD,
    colorBd: meta.colorBd,
    indexValue,
    cardCount: row.card_count ?? 0,
    avgCardPrice: pricedCount > 0 ? numeric(row.avg_card_price) : 0,
    chg7d,
    chg30d: nullableNumeric(row.chg_30d),
    up: (chg7d ?? 0) >= 0,
    topCards: summaryTopCards(row.top_cards),
  };
}

function mapCatalogRaritySummary(row: PublicRaritySummaryRow, index: number) {
  const color = CATALOG_RARITY_COLORS[index % CATALOG_RARITY_COLORS.length];
  const code = row.rarity_code || row.rarity_name || "Unknown";
  const name = row.rarity_name || row.rarity_code || "Unknown";
  const indexValue = numeric(row.index_value);
  const pricedCount = row.priced_count ?? 0;
  const chg7d = nullableNumeric(row.chg_7d);

  return {
    slug: slugify(code || name),
    name,
    code,
    subtitle: pricedCount > 0
      ? "Live market index for this game's imported rarity taxonomy."
      : "Catalog taxonomy imported for this game. Pricing is not enabled yet.",
    color: color.color,
    colorD: color.colorD,
    colorBd: color.colorBd,
    indexValue,
    cardCount: row.card_count ?? 0,
    avgCardPrice: pricedCount > 0 ? numeric(row.avg_card_price) : 0,
    chg7d,
    chg30d: nullableNumeric(row.chg_30d),
    up: (chg7d ?? 0) >= 0,
    spark: [10, 10],
    pricingStatus: pricedCount > 0 ? "priced" as const : "catalog_only" as const,
    topCards: summaryTopCards(row.top_cards),
  };
}

async function loadRaritySummaries(gameId: string, gameSlug: string) {
  const supabase = createCachedServiceClient(CATALOG_DATA_TTL_SECONDS);
  const rows = await loadPublicRaritySummaryRows(supabase, gameId);
  if (!rows) return null;

  if (gameSlug === ONE_PIECE_DB_SLUG) {
    return rows
      .map(mapOnePieceRaritySummary)
      .filter((rarity): rarity is NonNullable<typeof rarity> =>
        rarity != null && (rarity.indexValue > 0 || rarity.cardCount > 0)
      )
      .sort((a, b) => b.indexValue - a.indexValue);
  }

  return rows
    .map(mapCatalogRaritySummary)
    .filter((rarity) => rarity.cardCount > 0)
    .sort((a, b) => b.cardCount - a.cardCount || b.indexValue - a.indexValue);
}

export async function loadRarities(options: { game?: string | null } = {}): Promise<LoadedRarities> {
  const supabase = createCachedServiceClient(CATALOG_DATA_TTL_SECONDS);
  const gameResult = await resolveGameScope(supabase, options.game ?? null, {
    defaultToOnePiece: true,
    publicOnly: publicOnlyForCatalogPreview(),
  });

  if (gameResult.error) {
    throw new RaritiesLoadError(gameResult.error.message, gameResult.error.status);
  }
  const { game } = gameResult;

  const rarities = await cachedPublicData(
    publicDataCacheKey("api-rarities-v8-summary", game.id),
    async () => {
      const summaries = await loadRaritySummaries(game.id, game.slug);
      if (!summaries) {
        throw new RaritiesLoadError(
          `Rarity summaries are not available for ${game.name}. Run the public summary refresh before serving this page.`,
          503
        );
      }
      return summaries;
    },
    CATALOG_DATA_TTL_SECONDS
  );

  return { game: gameResponsePayload(game), rarities };
}
