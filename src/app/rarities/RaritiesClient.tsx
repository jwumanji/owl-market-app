"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import MarketCardImage from "@/components/market/MarketCardImage";
import { DEFAULT_PUBLIC_GAME_ROUTE_SLUG } from "@/lib/game-scope";
import { gamePath } from "@/lib/game-routes";
import type { RarityCard, RarityData } from "./rarities-data";
import {
  cardChange,
  cardMarketValue,
  rarityChange,
  representativeRarityCard,
  sortRarities,
  type RaritySort,
  type RarityTimeframe,
} from "./rarities-view";
import "./rarities-page.css";

const SORT_OPTIONS: Array<{ value: RaritySort; label: string }> = [
  { value: "index", label: "Total value" },
  { value: "average", label: "Avg card" },
  { value: "momentum", label: "Momentum" },
  { value: "cards", label: "Card count" },
];

function safeNumber(value: number | string | null | undefined) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeCards(rarity: RarityData) {
  return Array.isArray(rarity.topCards) ? rarity.topCards : [];
}

function rarityClass(rarity: string | null | undefined): string {
  const r = (rarity ?? "").toUpperCase();
  if (r.includes("MANGA") || r === "MR") return "rb-mr";
  if (r.includes("GOLDEN") || r === "GMR") return "rb-gmr";
  if (r.includes("SECRET") || r === "SEC") return "rb-sec";
  if (r.includes("SPECIAL") || r === "SP") return "rb-sp";
  if (r.includes("TREAS") || r === "TR") return "rb-tr";
  if (r.includes("ALT") || r === "AA") return "rb-aa";
  if (r.includes("SUPER") || r === "SR") return "rb-sr";
  if (r.includes("LEADER") || r === "L") return "rb-sr";
  if (r === "SAR") return "rb-sar";
  if (r === "PROMO") return "rb-promo";
  if (r === "SEALED") return "rb-sealed";
  return "rb-r";
}

function gameDisplayName(gameRouteSlug: string) {
  if (gameRouteSlug === DEFAULT_PUBLIC_GAME_ROUTE_SLUG) return "One Piece TCG";
  return gameRouteSlug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatCurrency(
  value: number | string | null | undefined,
  options: { compact?: boolean; decimals?: number } = {},
) {
  const amount = safeNumber(value);
  if (amount <= 0) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: options.compact ? "compact" : "standard",
    maximumFractionDigits: options.decimals ?? (amount >= 100 ? 0 : 2),
    minimumFractionDigits: options.decimals ?? 0,
  }).format(amount);
}

function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

function formatChange(value: number | string | null | undefined) {
  if (value == null) return "—";
  const amount = safeNumber(value);
  if (amount === 0) return "0%";
  return `${amount > 0 ? "+" : ""}${amount}%`;
}

function changeClass(value: number | string | null | undefined) {
  if (value == null) return "flat";
  const amount = safeNumber(value);
  if (amount === 0) return "flat";
  return amount > 0 ? "up" : "dn";
}

function cardHref(card: RarityCard, catalogOnly: boolean, gameRouteSlug: string) {
  if (catalogOnly && card.cardId) return gamePath(gameRouteSlug, `/catalog/${card.cardId}`);
  if (card.cardImageId) return gamePath(gameRouteSlug, `/card/${card.cardImageId}`);
  return undefined;
}

function RarityIndexCard({
  rarity,
  rank,
  active,
  sort,
  timeframe,
  onSelect,
}: {
  rarity: RarityData;
  rank: number;
  active: boolean;
  sort: RaritySort;
  timeframe: RarityTimeframe;
  onSelect: (slug: string, focusDetail?: boolean) => void;
}) {
  const catalogOnly = rarity.pricingStatus === "catalog_only";
  const topCard = representativeRarityCard(rarity);
  const topCardImage = topCard?.imagePreview ?? topCard?.imageSmall ?? null;
  const movement = rarityChange(rarity, timeframe);
  const metrics: Record<RaritySort, { label: string; value: string; tone?: string }> = {
    index: {
      label: catalogOnly ? "Catalog coverage" : "Total value",
      value: catalogOnly
        ? `${formatCount(safeNumber(rarity.cardCount))} cards`
        : formatCurrency(rarity.indexValue, { compact: true }),
    },
    average: {
      label: "Average card",
      value: catalogOnly ? "—" : formatCurrency(rarity.avgCardPrice),
    },
    momentum: {
      label: `${timeframe.toUpperCase()} movement`,
      value: catalogOnly ? "—" : formatChange(movement),
      tone: catalogOnly ? "flat" : changeClass(movement),
    },
    cards: {
      label: "Cards indexed",
      value: formatCount(safeNumber(rarity.cardCount)),
    },
  };
  const primaryMetric = metrics[sort];
  const cardCountLabel = `${formatCount(safeNumber(rarity.cardCount))} cards`;
  const categoryValueLabel = catalogOnly
    ? "Catalog only"
    : `${formatCurrency(rarity.indexValue, { compact: true })} total`;
  const averageLabel = catalogOnly ? "No pricing" : `${formatCurrency(rarity.avgCardPrice)} avg`;
  const metaLeft = sort === "cards" ? averageLabel : cardCountLabel;
  const metaRight = sort === "momentum" ? categoryValueLabel : formatChange(movement);
  const metaTone = sort === "momentum" || catalogOnly ? "flat" : changeClass(movement);

  return (
    <button
      type="button"
      className={`rar-index-card${active ? " active" : ""}`}
      style={{ ["--rar-card-color" as string]: rarity.color || "var(--gold)" }}
      aria-label={`Rank ${rank}, ${rarity.name}. Top card ${topCard?.name ?? "unavailable"}. ${primaryMetric.label}: ${primaryMetric.value}.${active ? " Currently selected." : ""}`}
      aria-controls="rarity-detail"
      aria-pressed={active}
      onClick={(event) => onSelect(rarity.slug, event.detail === 0)}
    >
      <div className="rar-index-card-head">
        <span className="rar-index-rank">
          {active ? <span className="rar-index-selected-mark" aria-hidden="true">✓</span> : null}
          #{rank}
        </span>
        <span className="rar-index-name" title={rarity.name}>{rarity.name}</span>
        <span className={`rb ${rarityClass(rarity.code)}`}>{rarity.code}</span>
      </div>

      <div className="rar-index-art">
        <MarketCardImage
          alt=""
          className="rar-index-image"
          fallbackTimeoutMs={0}
          fetchPriority={rank <= 2 ? "high" : "low"}
          height={168}
          imageUrl={topCardImage}
          imageUrlPreview={topCard?.imagePreview ?? null}
          imageUrlSmall={topCard?.imageSmall ?? null}
          loading={rank <= 2 ? "eager" : "lazy"}
          sourceSize="display"
          width={280}
        />
      </div>

      <div className="rar-index-card-body">
        <div className="rar-index-leader">
          <span className="rar-index-leader-label">Top card</span>
          <strong title={topCard?.name}>{topCard?.name ?? "Preview unavailable"}</strong>
        </div>

        <div className="rar-index-primary">
          <span>{primaryMetric.label}</span>
          <strong className={primaryMetric.tone}>{primaryMetric.value}</strong>
        </div>

        <div className="rar-index-meta">
          <span>{metaLeft}</span>
          <strong className={metaTone}>{metaRight}</strong>
        </div>
      </div>
    </button>
  );
}

function RarityIndex({
  rows,
  activeSlug,
  sort,
  timeframe,
  onSelect,
  onSortChange,
  onTimeframeChange,
}: {
  rows: RarityData[];
  activeSlug: string;
  sort: RaritySort;
  timeframe: RarityTimeframe;
  onSelect: (slug: string, focusDetail?: boolean) => void;
  onSortChange: (sort: RaritySort) => void;
  onTimeframeChange: (timeframe: RarityTimeframe) => void;
}) {
  const sortDescription = sort === "index"
    ? "Ranked by the combined market value of priced cards"
    : sort === "average"
      ? "Ranked by average priced-card value"
      : sort === "momentum"
        ? `Ranked by ${timeframe.toUpperCase()} category movement`
        : "Ranked by the number of cards in each category";

  return (
    <section className="rar-index-section" aria-labelledby="rarity-index-heading">
      <div className="rar-section-head">
        <div>
          <div className="rar-section-kicker">Compare the market</div>
          <h2 className="rar-section-title" id="rarity-index-heading">
            Rarity <em>index</em>
          </h2>
          <p className="rar-section-sub" aria-live="polite" aria-atomic="true">
            {sortDescription}. Select a rarity to explore its leaders.
          </p>
        </div>

        <div className="rar-filter-toolbar" aria-label="Rarity index controls">
          <div className="rar-filter-group rar-filter-rank-buttons">
            <span className="rar-filter-label">Rank by</span>
            <div className="rar-filter-pills" role="group" aria-label="Rank rarities by">
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={sort === option.value ? "active" : undefined}
                  aria-pressed={sort === option.value}
                  onClick={() => onSortChange(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <label className="rar-filter-group rar-filter-mobile">
            <span className="rar-filter-label">Rank by</span>
            <span className="rar-filter-select-shell">
              <select
                aria-label="Rank rarities by"
                value={sort}
                onChange={(event) => onSortChange(event.target.value as RaritySort)}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </span>
          </label>
          <div className="rar-filter-group compact">
            <span className="rar-filter-label">Change period</span>
            <div className="rar-filter-pills" role="group" aria-label="Rarity movement timeframe">
              {(["7d", "30d"] as const).map((period) => (
                <button
                  key={period}
                  type="button"
                  className={timeframe === period ? "active" : undefined}
                  aria-pressed={timeframe === period}
                  onClick={() => onTimeframeChange(period)}
                >
                  {period.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="rar-index-grid">
        {rows.map((rarity, index) => (
          <RarityIndexCard
            key={rarity.slug}
            rarity={rarity}
            rank={index + 1}
            active={rarity.slug === activeSlug}
            sort={sort}
            timeframe={timeframe}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}

function SelectedRarityHero({ rarity }: { rarity: RarityData }) {
  const catalogOnly = rarity.pricingStatus === "catalog_only";
  const indexValue = safeNumber(rarity.indexValue);
  const hasPricing = indexValue > 0 && !catalogOnly;

  return (
    <section
      className="rar-selected-hero"
      style={{
        ["--rar-color" as string]: rarity.color || "var(--gold)",
        ["--rar-glow" as string]: rarity.colorD || "rgba(232,160,32,0.18)",
      }}
      aria-labelledby="selected-rarity-heading"
    >
      <div className="rar-selected-copy">
        <div className="rar-selected-kicker">Selected rarity</div>
        <div className="rar-selected-title-row">
          <span className={`rb ${rarityClass(rarity.code)}`}>{rarity.code}</span>
          <h2 id="selected-rarity-heading" tabIndex={-1}>{rarity.name}</h2>
        </div>
        <p>{rarity.subtitle}</p>
        <div className="rar-selected-value-label">Total index value</div>
        <div className="rar-selected-value">{hasPricing ? formatCurrency(indexValue, { decimals: 2 }) : "—"}</div>
      </div>

      <div className="rar-selected-metrics">
        <div>
          <span>Average card</span>
          <strong>{hasPricing ? formatCurrency(rarity.avgCardPrice) : "—"}</strong>
        </div>
        <div>
          <span>Cards tracked</span>
          <strong>{formatCount(safeNumber(rarity.cardCount))}</strong>
        </div>
        <div>
          <span>7D movement</span>
          <strong className={changeClass(rarity.chg7d)}>{hasPricing ? formatChange(rarity.chg7d) : "—"}</strong>
        </div>
        <div>
          <span>30D movement</span>
          <strong className={changeClass(rarity.chg30d)}>{hasPricing ? formatChange(rarity.chg30d) : "—"}</strong>
        </div>
      </div>
    </section>
  );
}

function TopCard({
  card,
  index,
  rarity,
  catalogOnly,
  timeframe,
  gameRouteSlug,
}: {
  card: RarityCard;
  index: number;
  rarity: RarityData;
  catalogOnly: boolean;
  timeframe: RarityTimeframe;
  gameRouteSlug: string;
}) {
  const href = cardHref(card, catalogOnly, gameRouteSlug);
  const indexValue = safeNumber(rarity.indexValue);
  const marketValue = cardMarketValue(card);
  const share = indexValue > 0 ? (marketValue / indexValue) * 100 : 0;
  const movement = cardChange(card, timeframe);
  const content = (
    <>
      <div className="rar-top-card-head">
        <span className="rar-top-card-rank">#{index + 1}</span>
        <span className={`rb ${rarityClass(card.rarity)}`}>{card.rarity}</span>
      </div>
      <div className="rar-top-card-art">
        <MarketCardImage
          alt={`${card.name} card art`}
          className="rar-top-card-image"
          fallbackTimeoutMs={0}
          fetchPriority={index < 2 ? "high" : "low"}
          height={350}
          imageUrl={card.imagePreview ?? card.imageSmall ?? null}
          imageUrlPreview={card.imagePreview ?? null}
          imageUrlSmall={card.imageSmall ?? null}
          loading={index < 2 ? "eager" : "lazy"}
          sourceSize="display"
          width={250}
        />
      </div>
      <div className="rar-top-card-body">
        <div className="rar-top-card-name" title={card.name}>{card.name}</div>
        <div className="rar-top-card-meta">
          <span>{card.set || "Set pending"}</span>
          <span>{rarity.name}</span>
        </div>
        <div className="rar-top-card-stats">
          <div>
            <span>Market value</span>
            <strong>{catalogOnly ? "—" : formatCurrency(marketValue, { compact: marketValue >= 10_000 })}</strong>
          </div>
          <div className={`rar-top-card-change ${changeClass(movement)}`}>
            <span>{timeframe.toUpperCase()}</span>
            <strong>{catalogOnly ? "—" : formatChange(movement)}</strong>
          </div>
        </div>
        <div className="rar-top-card-share">
          {share > 0 ? `${share.toFixed(1)}% of the ${rarity.code} index` : "Catalog preview"}
        </div>
      </div>
    </>
  );

  if (href) {
    return (
      <Link href={href} className="rar-top-card" prefetch={false}>
        {content}
      </Link>
    );
  }

  return <div className="rar-top-card">{content}</div>;
}

function FullRankingTable({
  rarity,
  catalogOnly,
  gameRouteSlug,
}: {
  rarity: RarityData;
  catalogOnly: boolean;
  gameRouteSlug: string;
}) {
  const cards = safeCards(rarity);

  return (
    <div className="cards-table-wrap rar-full-ranking">
      <table className="cards-table">
        <colgroup>
          <col className="c0" />
          <col className="c1" />
          <col className="c2" />
          <col className="c3" />
          <col className="c4" />
          <col className="c5" />
          <col className="c6" />
          <col className="c7" />
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            <th>Card</th>
            <th>Rarity</th>
            <th className="r">Market</th>
            <th className="r">TCGPlayer</th>
            <th className="r">24H</th>
            <th className="r">7D</th>
            <th className="r">30D</th>
          </tr>
        </thead>
        <tbody>
          {cards.map((card, index) => {
            const href = cardHref(card, catalogOnly, gameRouteSlug);
            return (
              <tr key={`${card.cardId ?? card.cardImageId ?? card.name}-${index}`}>
                <td className="rank-n">{index + 1}</td>
                <td>
                  <div className="card-cell">
                    <MarketCardImage
                      alt={`${card.name} card art`}
                      className="rar-ranking-thumb"
                      fallbackTimeoutMs={0}
                      height={44}
                      imageUrl={card.imagePreview ?? card.imageSmall ?? null}
                      imageUrlPreview={card.imagePreview ?? null}
                      imageUrlSmall={card.imageSmall ?? null}
                      sourceSize="thumbnail"
                      width={32}
                    />
                    <div className="rar-ranking-identity">
                      {href ? (
                        <Link href={href} className="rar-card-name-link" prefetch={false}>
                          {card.name}
                        </Link>
                      ) : (
                        <div className="card-name">{card.name}</div>
                      )}
                      <span className="card-set-tag">{card.set}</span>
                    </div>
                  </div>
                </td>
                <td><span className={`rb ${rarityClass(card.rarity)}`}>{card.rarity}</span></td>
                <td className="price-r">{catalogOnly ? "—" : formatCurrency(cardMarketValue(card))}</td>
                <td className="price-r">{catalogOnly ? "—" : formatCurrency(card.tcg)}</td>
                <td className={`chg-r ${changeClass(card.chg1d)}`}>{catalogOnly ? "—" : formatChange(card.chg1d)}</td>
                <td className={`chg-r ${changeClass(card.chg7d)}`}>{catalogOnly ? "—" : formatChange(card.chg7d)}</td>
                <td className={`chg-r ${changeClass(card.chg30d)}`}>{catalogOnly ? "—" : formatChange(card.chg30d)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SelectedRarityCards({
  rarity,
  gameRouteSlug,
  timeframe,
  showFullRanking,
  onToggleFullRanking,
}: {
  rarity: RarityData;
  gameRouteSlug: string;
  timeframe: RarityTimeframe;
  showFullRanking: boolean;
  onToggleFullRanking: () => void;
}) {
  const catalogOnly = rarity.pricingStatus === "catalog_only";
  const topCards = safeCards(rarity);
  const featuredCards = topCards.slice(0, 5);

  return (
    <section className="rar-top-cards-section" aria-labelledby="rarity-top-cards-heading">
      <div className="rar-section-head rar-top-cards-head">
        <div>
          <div className="rar-section-kicker">Ranked by market value</div>
          <h2 className="rar-section-title" id="rarity-top-cards-heading">
            Top <em>cards</em>
          </h2>
          <p className="rar-section-sub">
            {featuredCards.length > 0
              ? `The leading ${rarity.name} cards, with ${timeframe.toUpperCase()} movement and share of the category.`
              : `No card ranking is available for ${rarity.name} yet.`}
          </p>
        </div>
        <Link href={gamePath(gameRouteSlug, catalogOnly ? "/catalog" : "/markets")} className="rar-section-action">
          Open {catalogOnly ? "catalog" : "markets"} <span aria-hidden="true">→</span>
        </Link>
      </div>

      {featuredCards.length > 0 ? (
        <>
          <div className="rar-top-card-grid">
            {featuredCards.map((card, index) => (
              <TopCard
                key={`${card.cardId ?? card.cardImageId ?? card.name}-${index}`}
                card={card}
                index={index}
                rarity={rarity}
                catalogOnly={catalogOnly}
                timeframe={timeframe}
                gameRouteSlug={gameRouteSlug}
              />
            ))}
          </div>

          {topCards.length > 5 ? (
            <div className="rar-ranking-actions">
              <button type="button" className="rar-see-all-btn" onClick={onToggleFullRanking}>
                {showFullRanking ? "Hide full ranking" : `View full top ${topCards.length}`}
              </button>
            </div>
          ) : null}

          {showFullRanking ? (
            <FullRankingTable rarity={rarity} catalogOnly={catalogOnly} gameRouteSlug={gameRouteSlug} />
          ) : null}
        </>
      ) : (
        <div className="rar-coming-soon">
          <p>Card ranking for <strong>{rarity.name}</strong> is coming soon.</p>
        </div>
      )}
    </section>
  );
}

export default function RaritiesClient({
  initialRarities,
  gameRouteSlug,
}: {
  initialRarities: RarityData[];
  gameRouteSlug: string;
}) {
  const [sort, setSort] = useState<RaritySort>("index");
  const [timeframe, setTimeframe] = useState<RarityTimeframe>("30d");
  const [activeRarity, setActiveRarity] = useState<string>(() =>
    sortRarities(initialRarities, "index", "30d")[0]?.slug ?? "",
  );
  const [showFullRanking, setShowFullRanking] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);

  const rankedRarities = useMemo(
    () => sortRarities(initialRarities, sort, timeframe),
    [initialRarities, sort, timeframe],
  );
  const active = initialRarities.find((rarity) => rarity.slug === activeRarity) ?? rankedRarities[0];
  const showEmpty = initialRarities.length === 0;
  const totalCards = initialRarities.reduce((sum, rarity) => sum + safeNumber(rarity.cardCount), 0);
  const rankedCards = initialRarities.reduce((sum, rarity) => sum + safeCards(rarity).length, 0);

  const selectRarity = useCallback((slug: string, focusDetail = false) => {
    setActiveRarity(slug);
    setShowFullRanking(false);
    window.requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detailRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      if (focusDetail) {
        detailRef.current?.querySelector<HTMLElement>("#selected-rarity-heading")?.focus({ preventScroll: true });
      }
    });
  }, []);

  return (
    <section className="rar-page">
      <section className="rar-page-hero" aria-labelledby="rarity-page-heading">
        <div className="breadcrumb rar-breadcrumb">
          <Link href="/" prefetch={false}>Moon Market</Link>
          <span className="bsep"> &rsaquo; </span>
          <span>Rarities</span>
        </div>
        <div className="rar-page-hero-grid">
          <div className="rar-page-heading">
            <div className="rar-page-eyebrow">{gameDisplayName(gameRouteSlug)}</div>
            <h1 id="rarity-page-heading">Rarity <em>Index</em></h1>
            <p>See which rarity groups hold the most market value, then open any category to find its leading cards.</p>
          </div>
          {!showEmpty ? (
            <div className="rar-page-stats" aria-label="Rarity market coverage">
              <div><strong>{formatCount(initialRarities.length)}</strong><span>Categories</span></div>
              <div><strong>{formatCount(totalCards)}</strong><span>Cards indexed</span></div>
              <div><strong>{formatCount(rankedCards)}</strong><span>Ranked leaders</span></div>
            </div>
          ) : null}
        </div>
      </section>

      {showEmpty ? (
        <div className="rar-coming-soon rar-empty-state">
          <p>No rarity taxonomy is available for <strong>{gameDisplayName(gameRouteSlug)}</strong> yet.</p>
          <Link href={gamePath(gameRouteSlug, "/catalog")} className="rar-section-action">
            Open catalog <span aria-hidden="true">→</span>
          </Link>
        </div>
      ) : active ? (
        <>
          <RarityIndex
            rows={rankedRarities}
            activeSlug={active.slug}
            sort={sort}
            timeframe={timeframe}
            onSelect={selectRarity}
            onSortChange={setSort}
            onTimeframeChange={setTimeframe}
          />
          <div ref={detailRef} id="rarity-detail" className="rar-detail-flow">
            <SelectedRarityHero rarity={active} />
            <SelectedRarityCards
              rarity={active}
              gameRouteSlug={gameRouteSlug}
              timeframe={timeframe}
              showFullRanking={showFullRanking}
              onToggleFullRanking={() => setShowFullRanking((value) => !value)}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}
