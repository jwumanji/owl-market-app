import { NextResponse } from "next/server";
import { getCurrentAdminUser } from "@/lib/admin-user";
import { normalizeMarketAlias } from "@/lib/card-market-names";
import { findCardAliasMatches, searchCardMatchAliases } from "@/lib/card-match-aliases";
import {
  PRIVATE_CUSTOM_CARD_SELECT,
  isMissingPrivateCustomCardsError,
  type PrivateCustomCardRow,
} from "@/lib/private-custom-cards";
import { gameParamFromRequest, resolveGameScope } from "@/lib/game-scope";
import { createServiceClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

type CardSearchRow = {
  id: string;
  name: string | null;
  market_name: string | null;
  card_number: string | null;
  rarity: string | null;
  image_url: string | null;
  image_url_small: string | null;
  set_id: string | null;
  sets: { code: string | null; name: string | null } | null;
  source?: "catalog" | "custom";
};

const SEARCH_SELECT = `
  id, name, market_name, card_number, rarity, image_url, image_url_small, set_id,
  sets!cards_set_game_fk (code, name)
`;

const STOP_WORDS = new Set([
  "the",
  "and",
  "card",
  "cards",
  "one",
  "piece",
  "english",
  "version",
  "japanese",
  "set",
  "2024",
  "2025",
]);

function normalizeSearchText(value: string | null | undefined) {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function searchTokens(query: string) {
  const tokens = normalizeSearchText(query)
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));

  return Array.from(new Set(tokens)).slice(0, 8);
}

function scoreCard(card: CardSearchRow, query: string, tokens: string[]) {
  const set = Array.isArray(card.sets) ? card.sets[0] : card.sets;
  const name = normalizeSearchText(card.name);
  const marketName = normalizeSearchText(card.market_name);
  const number = normalizeSearchText(card.card_number);
  const setCode = normalizeSearchText(set?.code);
  const setName = normalizeSearchText(set?.name);
  const haystack = `${marketName} ${name} ${number} ${setCode} ${setName}`;
  const normalizedQuery = normalizeSearchText(query);
  let score = 0;

  if (normalizedQuery && haystack.includes(normalizedQuery)) score += 80;
  for (const token of tokens) {
    if (number.includes(token)) score += /^\d+$/.test(token) ? 35 : 18;
    if (marketName.includes(token)) score += 28;
    if (name.includes(token)) score += 18;
    if (setName.includes(token)) score += 14;
    if (setCode === token) score += 20;
  }

  if (tokens.includes("anniversary") && set?.code === "P") score += 25;
  if (tokens.includes("promo") && set?.code === "P") score += 30;
  if (/monkey|luffy/.test(normalizedQuery) && /monkey.*luffy|luffy/.test(name)) score += 20;

  return score;
}

function searchKey(card: CardSearchRow) {
  return `${card.source ?? "catalog"}:${card.id}`;
}

function customCardToSearchRow(card: PrivateCustomCardRow): CardSearchRow {
  return {
    id: card.id,
    name: card.name,
    market_name: null,
    card_number: card.card_number,
    rarity: "Private",
    image_url: card.image_url,
    image_url_small: card.image_url_small,
    set_id: null,
    sets: { code: card.set_code, name: "Private Custom" },
    source: "custom",
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q")?.trim();

  if (!query || query.length < 2) {
    return NextResponse.json([]);
  }

  const tokens = searchTokens(query);
  const queryTerms = tokens.length > 0
    ? tokens
    : normalizeSearchText(query).split(/\s+/).filter(Boolean).slice(0, 8);
  const marketAliasQuery = normalizeMarketAlias(query);
  if (queryTerms.length === 0 && marketAliasQuery.length < 2) {
    return NextResponse.json([]);
  }

  const supabase = createServiceClient();
  const [gameResult, currentUser] = await Promise.all([
    resolveGameScope(supabase, gameParamFromRequest(request)),
    getCurrentAdminUser(),
  ]);

  if (gameResult.error) {
    return NextResponse.json({ error: gameResult.error.message }, { status: gameResult.error.status });
  }
  const { game } = gameResult;
  const candidates = new Map<string, CardSearchRow>();
  const aliasBoosts = new Map<string, number>();
  const aliasInput = { rawName: query, sourceType: "psa_import" as const };
  const termSearchPromise = marketAliasQuery.length >= 2
    ? supabase.rpc("search_card_ids_by_terms", {
        p_game_id: game.id,
        p_query: query,
        p_limit: 100,
      })
    : Promise.resolve({ data: [], error: null });
  const [aliasResult, termSearchResult] = await Promise.all([
    searchCardMatchAliases(supabase, aliasInput, game.id),
    termSearchPromise,
  ]);
  const aliasMatches = findCardAliasMatches(aliasInput, aliasResult.aliases, 60).slice(0, 12);
  let marketSearchMatches: Array<{ card_id: string; match_rank: number }> = [];
  if (marketAliasQuery.length >= 2) {
    if (!termSearchResult.error) {
      marketSearchMatches = (termSearchResult.data ?? []) as Array<{ card_id: string; match_rank: number }>;
    } else {
      const fallbackResult = await supabase
        .from("card_market_aliases")
        .select("card_id")
        .eq("game_id", game.id)
        .ilike("normalized_alias", `%${marketAliasQuery}%`)
        .limit(100);

      if (fallbackResult.error) {
        return NextResponse.json({ error: termSearchResult.error.message }, { status: 500 });
      }
      marketSearchMatches = (fallbackResult.data ?? []).map((row) => ({
        card_id: row.card_id,
        match_rank: 240,
      }));
    }
  }

  for (const match of marketSearchMatches) {
    aliasBoosts.set(match.card_id, Math.max(aliasBoosts.get(match.card_id) ?? 0, match.match_rank));
  }
  for (const match of aliasMatches) {
    aliasBoosts.set(match.alias.card_id, Math.max(aliasBoosts.get(match.alias.card_id) ?? 0, match.score + 120));
  }

  const boostedCardIds = Array.from(aliasBoosts.keys());
  const boostedCardsPromise = boostedCardIds.length > 0
    ? supabase
      .from("cards")
      .select(SEARCH_SELECT)
      .eq("game_id", game.id)
      .in("id", boostedCardIds)
    : Promise.resolve({ data: [], error: null });
  const directCardsPromise = supabase
      .from("cards")
      .select(SEARCH_SELECT)
      .eq("game_id", game.id)
      .or(queryTerms.flatMap((token) => [
        `market_name.ilike.%${token}%`,
        `name.ilike.%${token}%`,
        `card_number.ilike.%${token}%`,
      ]).join(","))
      .limit(160);
  const setsPromise = tokens.length > 0
    ? supabase
      .from("sets")
      .select("id")
      .eq("game_id", game.id)
      .or(tokens.flatMap((token) => [
        `name.ilike.%${token}%`,
        `code.ilike.%${token}%`,
      ]).join(","))
      .limit(50)
    : Promise.resolve({ data: [], error: null });
  const customCardsPromise = currentUser
    ? supabase
        .from("custom_cards")
        .select(PRIVATE_CUSTOM_CARD_SELECT)
        .eq("user_id", currentUser.id)
        .eq("game_id", game.id)
        .or(queryTerms.flatMap((token) => [
          `name.ilike.%${token}%`,
          `card_number.ilike.%${token}%`,
          `set_code.ilike.%${token}%`,
        ]).join(","))
        .limit(100)
    : Promise.resolve({ data: [], error: null });

  const [boostedCardsResult, directCardsResult, setsResult, customCardsResult] = await Promise.all([
    boostedCardsPromise,
    directCardsPromise,
    setsPromise,
    customCardsPromise,
  ]);

  for (const result of [boostedCardsResult, directCardsResult]) {
    if (result.error) {
      return NextResponse.json({ error: result.error.message }, { status: 500 });
    }
    for (const card of (result.data ?? []) as unknown as CardSearchRow[]) {
      const catalogCard = { ...card, source: "catalog" as const };
      candidates.set(searchKey(catalogCard), catalogCard);
    }
  }

  if (setsResult.error) {
    return NextResponse.json({ error: setsResult.error.message }, { status: 500 });
  }
  const setIds = (setsResult.data ?? []).map((set) => set.id).filter(Boolean);
  if (setIds.length > 0) {
    const setCardsResult = await supabase
      .from("cards")
      .select(SEARCH_SELECT)
      .eq("game_id", game.id)
      .in("set_id", setIds)
      .limit(120);

    if (setCardsResult.error) {
      return NextResponse.json({ error: setCardsResult.error.message }, { status: 500 });
    }
    for (const card of (setCardsResult.data ?? []) as unknown as CardSearchRow[]) {
      const catalogCard = { ...card, source: "catalog" as const };
      candidates.set(searchKey(catalogCard), catalogCard);
    }
  }

  if (customCardsResult.error && !isMissingPrivateCustomCardsError(customCardsResult.error)) {
    return NextResponse.json({ error: customCardsResult.error.message }, { status: 500 });
  }
  if (!customCardsResult.error) {
    for (const card of (customCardsResult.data ?? []) as unknown as PrivateCustomCardRow[]) {
      const customCard = customCardToSearchRow(card);
      candidates.set(searchKey(customCard), customCard);
    }
  }

  const scored = Array.from(candidates.values())
    .map((card) => ({
      card,
      score:
        scoreCard(card, query, tokens) +
        (card.source === "catalog" ? aliasBoosts.get(card.id) ?? 0 : 35),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || (a.card.name ?? "").localeCompare(b.card.name ?? ""))
    .slice(0, 30)
    .map(({ card }) => card);

  return NextResponse.json(scored);
}
