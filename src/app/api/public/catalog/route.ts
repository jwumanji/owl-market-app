import { NextResponse } from "next/server";
import {
  cleanPublicCatalogText,
  loadPublicCatalogPage,
  PUBLIC_CATALOG_PAGE_SIZE,
  type PublicCatalogCursor,
} from "@/lib/public-catalog";

export const runtime = "nodejs";
export const preferredRegion = "bom1";
export const dynamic = "force-dynamic";

function optionalParam(searchParams: URLSearchParams, key: string, maxLength = 100) {
  return cleanPublicCatalogText(searchParams.get(key), maxLength) || undefined;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function cursorFromParams(searchParams: URLSearchParams): {
  cursor: PublicCatalogCursor | null;
  error: string | null;
} {
  const encoded = searchParams.get("cursor");
  if (encoded === null) return { cursor: null, error: null };
  if (!encoded) return { cursor: null, error: "The catalog cursor is invalid." };
  if (encoded.length > 512 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return { cursor: null, error: "The catalog cursor is invalid." };
  }

  try {
    const value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<string, unknown>;
    const id = typeof value.id === "string" ? value.id : "";
    const rank = value.rank;
    const cardNumber = value.cardNumber;
    const validRank = rank === null || (typeof rank === "number" && Number.isFinite(rank));
    const validCardNumber = cardNumber === null || (
      typeof cardNumber === "string" &&
      cardNumber.length <= 120 &&
      !/[\u0000-\u001f\u007f]/.test(cardNumber)
    );
    if (value.v !== 1 || !isUuid(id) || !validRank || !validCardNumber) {
      return { cursor: null, error: "The catalog cursor is invalid." };
    }
    return { cursor: { id, rank, cardNumber }, error: null } as {
      cursor: PublicCatalogCursor;
      error: null;
    };
  } catch {
    return { cursor: null, error: "The catalog cursor is invalid." };
  }
}

function cacheControl(hasSearch: boolean) {
  return hasSearch
    ? "public, max-age=0, s-maxage=60, stale-while-revalidate=300"
    : "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400";
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const gameRouteSlug = optionalParam(searchParams, "game", 80);
  if (!gameRouteSlug) {
    return NextResponse.json(
      { ok: false, error: { code: "GAME_REQUIRED", message: "A game is required." } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsedCursor = cursorFromParams(searchParams);
  if (parsedCursor.error) {
    return NextResponse.json(
      { ok: false, error: { code: "INVALID_CURSOR", message: parsedCursor.error } },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const query = optionalParam(searchParams, "q", 80);
  const result = await loadPublicCatalogPage({
    gameRouteSlug,
    set: optionalParam(searchParams, "set"),
    rarity: optionalParam(searchParams, "rarity"),
    variant: optionalParam(searchParams, "variant"),
    domain: optionalParam(searchParams, "domain"),
    type: optionalParam(searchParams, "type"),
    franchise: optionalParam(searchParams, "franchise"),
    query,
    cursor: parsedCursor.cursor,
    limit: PUBLIC_CATALOG_PAGE_SIZE,
  });

  if (!result.ok) {
    const errorCode = result.error.code.toLowerCase();
    const status = errorCode === "game_not_found"
      ? 404
      : errorCode === "invalid_filter" || errorCode === "invalid_cursor"
        ? 400
        : 503;
    return NextResponse.json(result, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(result, {
    headers: {
      "Cache-Control": cacheControl(Boolean(query)),
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
