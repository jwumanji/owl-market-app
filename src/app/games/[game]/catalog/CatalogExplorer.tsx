"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { gamePath } from "@/lib/game-routes";
import { RIFTBOUND_CARD_TYPES, RIFTBOUND_DOMAINS } from "@/lib/games/riftbound-catalog";
import type {
  PublicCatalogCursor,
  PublicCatalogFilters,
  PublicCatalogPage,
  PublicCatalogResult,
} from "@/lib/public-catalog";

type HistoryMode = "push" | "replace";
type FilterKey = keyof PublicCatalogFilters;

type CatalogExplorerProps = {
  initialData: PublicCatalogPage;
  initialFilters?: PublicCatalogFilters;
  lockedFilters?: PublicCatalogFilters;
  basePath: string;
};

const FILTER_KEYS: FilterKey[] = [
  "set",
  "rarity",
  "variant",
  "domain",
  "type",
  "franchise",
  "query",
];

function cleanFilter(value: string | null | undefined, maxLength = 100) {
  return (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function normalizeFilters(filters: PublicCatalogFilters): PublicCatalogFilters {
  const normalized: PublicCatalogFilters = {};
  for (const key of FILTER_KEYS) {
    const value = cleanFilter(filters[key], key === "query" ? 80 : 100);
    if (value) normalized[key] = value;
  }
  return normalized;
}

function mergeFilters(...filters: PublicCatalogFilters[]) {
  return normalizeFilters(Object.assign({}, ...filters));
}

function filtersKey(filters: PublicCatalogFilters) {
  return FILTER_KEYS.map((key) => `${key}:${filters[key] ?? ""}`).join("|");
}

function filtersFromUrl(searchParams: URLSearchParams): PublicCatalogFilters {
  return normalizeFilters({
    set: searchParams.get("set") ?? undefined,
    rarity: searchParams.get("rarity") ?? undefined,
    variant: searchParams.get("variant") ?? undefined,
    domain: searchParams.get("domain") ?? undefined,
    type: searchParams.get("type") ?? undefined,
    franchise: searchParams.get("franchise") ?? undefined,
    query: searchParams.get("q") ?? undefined,
  });
}

function visibleUrl(basePath: string, filters: PublicCatalogFilters, locked: PublicCatalogFilters) {
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (!value || value === locked[key]) continue;
    params.set(key === "query" ? "q" : key, value);
  }
  const query = params.toString();
  return `${basePath}${query ? `?${query}` : ""}${window.location.hash}`;
}

function encodeCursor(cursor: PublicCatalogCursor) {
  const bytes = new TextEncoder().encode(JSON.stringify({
    v: 1,
    rank: cursor.rank,
    cardNumber: cursor.cardNumber,
    id: cursor.id,
  }));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function requestCatalog(
  gameRouteSlug: string,
  filters: PublicCatalogFilters,
  cursor: PublicCatalogCursor | null,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({ game: gameRouteSlug });
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key === "query" ? "q" : key, value);
  }
  if (cursor) params.set("cursor", encodeCursor(cursor));

  const response = await fetch(`/api/public/catalog?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal,
  });
  const result = (await response.json()) as PublicCatalogResult;
  if (!response.ok || !result.ok) {
    throw new Error(!result.ok ? result.error.message : "Unable to load the catalog.");
  }
  return result;
}

function formatNumber(value: number) {
  return value.toLocaleString("en-US");
}

export default function CatalogExplorer({
  initialData,
  initialFilters = {},
  lockedFilters = {},
  basePath,
}: CatalogExplorerProps) {
  const lockedRef = useRef(normalizeFilters(lockedFilters));
  const initialFiltersRef = useRef(mergeFilters(initialFilters, lockedRef.current));
  const initialDataRef = useRef(initialData);
  const initialKeyRef = useRef(filtersKey(initialFiltersRef.current));
  const requestRef = useRef<AbortController | null>(null);

  const [filters, setFilters] = useState<PublicCatalogFilters>(initialFiltersRef.current);
  const [searchInput, setSearchInput] = useState(initialFiltersRef.current.query ?? "");
  const [data, setData] = useState(initialData);
  const [hydrated, setHydrated] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentKey = useMemo(() => filtersKey(filters), [filters]);
  const gameRouteSlug = initialData.game.routeSlug;

  const applyFilters = useCallback((nextFilters: PublicCatalogFilters, mode: HistoryMode) => {
    const next = mergeFilters(nextFilters, lockedRef.current);
    const nextUrl = visibleUrl(basePath, next, lockedRef.current);
    if (mode === "push") window.history.pushState(null, "", nextUrl);
    else window.history.replaceState(null, "", nextUrl);
    setFilters(next);
  }, [basePath]);

  useEffect(() => {
    const readLocation = () => {
      const fromLocation = filtersFromUrl(new URLSearchParams(window.location.search));
      const next = mergeFilters(initialFiltersRef.current, fromLocation, lockedRef.current);
      setSearchInput(next.query ?? "");
      setFilters(next);
    };

    readLocation();
    setHydrated(true);
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  useEffect(() => {
    if (!hydrated) return;

    requestRef.current?.abort();
    setIsLoadingMore(false);
    if (currentKey === initialKeyRef.current) {
      setData(initialDataRef.current);
      setError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    requestRef.current = controller;
    setIsLoading(true);
    setError(null);
    requestCatalog(gameRouteSlug, filters, null, controller.signal)
      .then((result) => setData(result))
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return;
        setError(requestError instanceof Error ? requestError.message : "Unable to load the catalog.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [currentKey, filters, gameRouteSlug, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const nextQuery = cleanFilter(searchInput, 80);
    if (nextQuery === (filters.query ?? "")) return;
    const timeout = window.setTimeout(() => {
      applyFilters({ ...filters, query: nextQuery || undefined }, "replace");
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [applyFilters, filters, hydrated, searchInput]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const selectFilter = (key: FilterKey, value: string) => {
    const isActive = filters[key] === value;
    applyFilters({ ...filters, [key]: isActive ? undefined : value }, "push");
  };

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyFilters({ ...filters, query: cleanFilter(searchInput, 80) || undefined }, "push");
  };

  const clearFilters = () => {
    const next = { ...lockedRef.current };
    setSearchInput(next.query ?? "");
    applyFilters(next, "push");
  };

  const loadMore = async () => {
    if (!data.nextCursor || isLoading || isLoadingMore) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setIsLoadingMore(true);
    setError(null);
    try {
      const nextPage = await requestCatalog(gameRouteSlug, filters, data.nextCursor, controller.signal);
      setData((current) => {
        const knownIds = new Set(current.cards.map((card) => card.id));
        const newCards = nextPage.cards.filter((card) => !knownIds.has(card.id));
        return {
          ...nextPage,
          cards: [...current.cards, ...newCards],
        };
      });
    } catch (requestError) {
      if (!controller.signal.aborted) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load more cards.");
      }
    } finally {
      if (!controller.signal.aborted) setIsLoadingMore(false);
    }
  };

  const hasClearableFilters = FILTER_KEYS.some((key) => filters[key] && filters[key] !== lockedRef.current[key]);
  const selectedFranchise = filters.franchise;
  const isPromoCatalog = lockedRef.current.variant === "PROMO";

  return (
    <section className="catalog-page">
      <div className="catalog-breadcrumb">
        <Link href={gamePath(data.game.routeSlug)}>{data.game.name}</Link>
        <span>›</span>
        <span>{isPromoCatalog ? "Promos" : "Cards"}</span>
      </div>

      <header className="catalog-hero">
        <div>
          <div className="catalog-kicker">
            {selectedFranchise ? "Franchise cards" : isPromoCatalog ? "Promotional cards" : "Catalog cards"}
          </div>
          <h1>{selectedFranchise ?? (isPromoCatalog ? `${data.game.name} Promos` : data.game.name)}</h1>
          <p>
            {selectedFranchise
              ? `Browse every ${selectedFranchise} card in the ${data.game.name} catalog.`
              : isPromoCatalog
                ? `Browse promotional ${data.game.name} printings with the same fast search and filters as the full catalog.`
                : `Search and filter the complete ${data.game.name} card catalog, then open any card for its full details.`}
          </p>
        </div>
        <div className="catalog-count" aria-live="polite">
          <span>{formatNumber(data.totalCards)}</span>
          cards
        </div>
      </header>

      <div className="catalog-toolbar">
        <form className="catalog-search" role="search" onSubmit={submitSearch}>
          <label className="catalog-sr-only" htmlFor={`catalog-search-${data.game.slug}`}>
            Search {data.game.name} cards
          </label>
          <input
            id={`catalog-search-${data.game.slug}`}
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search card name or number"
            autoComplete="off"
          />
          <button type="submit">Search</button>
        </form>
        <button
          type="button"
          className="catalog-clear"
          disabled={!hasClearableFilters}
          onClick={clearFilters}
        >
          Clear filters
        </button>
      </div>

      {selectedFranchise && (
        <div className="catalog-active-filter" aria-label="Active franchise filter">
          <span>Franchise</span>
          <button type="button" onClick={() => selectFilter("franchise", selectedFranchise)}>
            {selectedFranchise} <span aria-hidden="true">×</span>
          </button>
        </div>
      )}

      <div className="catalog-filter-row">
        <FilterGroup
          title="Sets"
          value={filters.set}
          onSelect={(value) => selectFilter("set", value)}
          items={data.sets.map((set) => ({
            value: set.slug,
            label: set.code ?? set.slug,
            title: `${set.name} · ${formatNumber(set.cardCount)} cards`,
          }))}
        />
        <FilterGroup
          title="Rarities"
          value={filters.rarity}
          onSelect={(value) => selectFilter("rarity", value)}
          items={data.rarities.flatMap((rarity) => rarity.code ? [{
            value: rarity.code,
            label: rarity.name ?? rarity.code,
          }] : [])}
        />
        <FilterGroup
          title="Variants"
          value={filters.variant}
          lockedValue={lockedRef.current.variant}
          onSelect={(value) => selectFilter("variant", value)}
          items={data.variants.flatMap((variant) => variant.code ? [{
            value: variant.code,
            label: variant.name ?? variant.code,
          }] : [])}
        />
        {data.game.slug === "riftbound" && (
          <FilterGroup
            title="Domains"
            value={filters.domain}
            onSelect={(value) => selectFilter("domain", value)}
            items={RIFTBOUND_DOMAINS.map((domain) => ({ value: domain, label: domain }))}
          />
        )}
        {data.game.slug === "riftbound" && (
          <FilterGroup
            title="Card types"
            value={filters.type}
            onSelect={(value) => selectFilter("type", value)}
            items={RIFTBOUND_CARD_TYPES.map((type) => ({ value: type, label: type }))}
          />
        )}
      </div>

      <div className="catalog-results-meta" aria-live="polite">
        <span>
          Showing {formatNumber(data.cards.length)} of {formatNumber(data.totalCards)} cards
        </span>
        {(isLoading || isLoadingMore) && <span className="catalog-loading-label">Updating…</span>}
      </div>

      {error && (
        <div className="catalog-warning" role="alert">
          {error} <button type="button" onClick={() => applyFilters({ ...filters }, "replace")}>Try again</button>
        </div>
      )}

      <div className={`catalog-table-wrap${isLoading ? " is-loading" : ""}`} aria-busy={isLoading}>
        <div className="catalog-table-head" aria-hidden="true">
          <span>Card</span>
          <span>Set</span>
          <span>Rarity</span>
          <span>Variant</span>
          <span>Cost</span>
          <span>Type</span>
          <span>Domain</span>
        </div>
        {data.cards.length === 0 && !isLoading ? (
          <div className="catalog-empty">No cards match these filters.</div>
        ) : (
          data.cards.map((card) => (
            <Link
              className="catalog-row"
              key={card.id}
              href={gamePath(data.game.routeSlug, `/catalog/${card.id}`)}
              prefetch={false}
            >
              <span className="catalog-card-name">
                <b>{card.cardNumber ?? card.cardImageId ?? "No number"}</b>
                <strong>{card.marketName ?? card.name}</strong>
                {card.marketName ? <small>{card.name}</small> : null}
              </span>
              <span title={card.setName ?? undefined}>{card.setCode ?? "No set"}</span>
              <span>{card.rarity ?? "Unknown"}</span>
              <span>{card.variantLabel ?? "Base"}</span>
              <span>{card.displayCost}</span>
              <span>{card.displayType}</span>
              <span>{card.displayDomains ?? "—"}</span>
            </Link>
          ))
        )}
        {isLoading && <div className="catalog-loading-bar" aria-hidden="true" />}
      </div>

      {data.hasMore && data.nextCursor && (
        <div className="catalog-pagination">
          <span>{formatNumber(data.cards.length)} loaded</span>
          <button type="button" disabled={isLoading || isLoadingMore} onClick={loadMore}>
            {isLoadingMore ? "Loading…" : "Load more cards"}
          </button>
        </div>
      )}
    </section>
  );
}

function FilterGroup({
  title,
  items,
  value,
  lockedValue,
  onSelect,
}: {
  title: string;
  items: Array<{ value: string; label: string; title?: string }>;
  value?: string;
  lockedValue?: string;
  onSelect: (value: string) => void;
}) {
  const visibleItems = lockedValue ? items.filter((item) => item.value === lockedValue) : items;
  if (visibleItems.length === 0) return null;

  return (
    <div className="catalog-filter-group">
      <div className="catalog-filter-title">{title}</div>
      <div>
        {visibleItems.map((item) => (
          <button
            type="button"
            key={item.value}
            title={item.title}
            className={value === item.value ? "active" : ""}
            aria-pressed={value === item.value}
            disabled={Boolean(lockedValue)}
            onClick={() => onSelect(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
