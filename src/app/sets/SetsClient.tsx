"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { gamePath } from "@/lib/game-routes";
import {
  SET_CATEGORY_ORDER,
  SET_CATEGORY_SHORT_CODES,
  SET_TYPE_LABELS,
  categoryForSet,
  categoryLabel,
  classifySetType,
  type SetCategoryKey,
} from "./set-taxonomy";
import type { SetData, SetIndexHistoryPoint } from "./sets-data";
import SetThumb from "./SetThumb";
import "./sets.css";

type SortKey = "price" | "chg7d" | "chg30d" | "uniqueCards" | "code" | "name";
type SortDir = "asc" | "desc";
type CategoryFilter = "all" | SetCategoryKey;

type CategorySummary = {
  key: SetCategoryKey;
  label: string;
  members: SetData[];
  liveMembers: SetData[];
  leader: SetData;
  value: number;
  change7d: number | null;
  change30d: number | null;
  uniqueCards: number;
  printings: number;
  pricedPrintings: number;
  unknownCounts: number;
  history: SetIndexHistoryPoint[];
  color: string;
};

type IndexCardSummary = Omit<CategorySummary, "key"> & {
  key: CategoryFilter;
  shortCode: string;
};

type CategoryRow = {
  summary: CategorySummary;
  members: SetData[];
  visibleMembers: SetData[];
  filtered: boolean;
};

const CATEGORY_COLORS: Record<SetCategoryKey, string> = {
  booster: "#E89512",
  extra_premium: "#8A63D2",
  starter: "#1F6F9F",
  promo_cards: "#D95D96",
  promo_products: "#D9633B",
  organized: "#2D9961",
};

const CATEGORY_DESCRIPTIONS: Record<SetCategoryKey, string> = {
  booster: "Core booster releases ranked within their own market index.",
  extra_premium: "Extra and premium releases with concentrated collector value.",
  starter: "Preconstructed decks and their complete singles-basket value.",
  promo_cards: "Promotion-card pools tracked as their own release family.",
  promo_products: "Official collections and special products with catalog coverage.",
  organized: "Tournament and organized-play releases tracked separately.",
};

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function fmtUsd(value: number | null | undefined) {
  const number = finiteNumber(value);
  if (number == null) return "—";
  return `$${number.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(value: number | null | undefined) {
  const number = finiteNumber(value);
  if (number == null) return "—";
  const rendered = Math.abs(number).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${number > 0 ? "+" : number < 0 ? "−" : ""}${rendered}%`;
}

function uniqueCardCount(set: SetData) {
  return Math.max(0, set.uniqueCards ?? set.cardsTotal ?? set.cards);
}

function printingCount(set: SetData) {
  return Math.max(0, set.printings ?? set.cardsTotal ?? set.cards);
}

function pricedPrintingCount(set: SetData) {
  return Math.max(0, set.pricedPrintings ?? set.cards);
}

function isCatalogOnly(set: SetData) {
  return set.pricingStatus === "catalog_only" || pricedPrintingCount(set) === 0;
}

function hasLivePricing(set: SetData) {
  return set.sourceKind !== "catalog_product"
    && set.pricingStatus === "priced"
    && !isCatalogOnly(set)
    && (finiteNumber(set.price) ?? 0) > 0;
}

function hasSealedMarketPricing(set: SetData) {
  return set.pricingStatus === "sealed_market" && (finiteNumber(set.price) ?? 0) > 0;
}

function weightedChange(sets: SetData[], field: "chg7d" | "chg30d") {
  let weighted = 0;
  let weight = 0;
  for (const set of sets) {
    const value = finiteNumber(set[field]);
    const price = finiteNumber(set.price);
    if (value == null || price == null || price <= 0) continue;
    weighted += value * price;
    weight += price;
  }
  return weight > 0 ? weighted / weight : null;
}

function aggregateHistory(sets: SetData[]): SetIndexHistoryPoint[] {
  const setsWithHistory = sets.filter((set) => (set.history?.length ?? 0) > 0);
  if (setsWithHistory.length === 0) return [];

  const byDate = new Map<string, SetIndexHistoryPoint & { contributors: number }>();
  for (const set of setsWithHistory) {
    for (const point of set.history ?? []) {
      const current = byDate.get(point.date) ?? {
        date: point.date,
        value: 0,
        cardCount: 0,
        pricedCount: 0,
        contributors: 0,
      };
      current.value += point.value;
      current.cardCount += point.cardCount;
      current.pricedCount += point.pricedCount;
      current.contributors += 1;
      byDate.set(point.date, current);
    }
  }

  // Suppress partial snapshot days that would otherwise look like a market crash.
  const requiredContributors = Math.max(1, Math.ceil(setsWithHistory.length * 0.75));
  return Array.from(byDate.values())
    .filter((point) => point.contributors >= requiredContributors)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((point) => ({
      date: point.date,
      value: point.value,
      cardCount: point.cardCount,
      pricedCount: point.pricedCount,
    }));
}

function formatSnapshotDate(value: string | null) {
  if (!value) return "History pending";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf())) return "History pending";
  return `Through ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })}`;
}

function formatShortSnapshotDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf())) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function MetricDelta({ value, period, compact = false }: { value: number | null; period: string; compact?: boolean }) {
  const number = finiteNumber(value);
  const direction = number == null || number === 0 ? "flat" : number > 0 ? "up" : "dn";
  return (
    <span className={`sets-v2-delta ${direction}${compact ? " compact" : ""}`}>
      {number != null && number !== 0 ? <span aria-hidden>{number > 0 ? "↑" : "↓"}</span> : null}
      {fmtPct(number)} <small>{period}</small>
    </span>
  );
}

function SparkSVG({ data, up, w = 260, h = 40, dark = false }: { data: number[]; up: boolean; w?: number; h?: number; dark?: boolean }) {
  if (!data || data.length < 2) return <span className="sets-v2-spark-empty" />;
  const finiteData = data.filter(Number.isFinite);
  if (finiteData.length < 2) return <span className="sets-v2-spark-empty" />;
  const min = Math.min(...finiteData);
  const max = Math.max(...finiteData);
  const range = max - min || 1;
  const pad = 3;
  const points = finiteData.map((value, index) => {
    const x = pad + (index / (finiteData.length - 1)) * (w - pad * 2);
    const y = h - pad - ((value - min) / range) * (h - pad * 2);
    return [x.toFixed(1), y.toFixed(1)] as const;
  });
  const line = points.map((point) => point.join(",")).join(" ");
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const area = `${first[0]},${h} ${line} ${last[0]},${h}`;
  const stroke = dark ? (up ? "#68C692" : "#FF8585") : (up ? "#2D9961" : "#B83232");
  const fill = dark ? (up ? "rgba(104,198,146,0.18)" : "rgba(255,133,133,0.14)") : (up ? "rgba(45,153,97,0.14)" : "rgba(184,50,50,0.10)");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="presentation" focusable="false">
      <polygon points={area} fill={fill} />
      <polyline points={line} fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.7" fill={stroke} />
    </svg>
  );
}

function SetIndexHero({ summary }: { summary: IndexCardSummary }) {
  const hasIndex = summary.liveMembers.length > 0;
  const coverage = summary.printings > 0 ? (summary.pricedPrintings / summary.printings) * 100 : null;
  const history = summary.history;
  const spark = history.map((point) => point.value);
  const hasHistory = spark.length >= 2;
  const historyTrend = !hasHistory
    ? "pending"
    : spark[spark.length - 1]! > spark[0]!
      ? "up"
      : spark[spark.length - 1]! < spark[0]!
        ? "down"
        : "flat";
  const historyTrendLabel = historyTrend === "up"
    ? "Trending up"
    : historyTrend === "down"
      ? "Trending down"
      : historyTrend === "flat"
        ? "Flat"
        : "History pending";
  const historyTrendClass = historyTrend === "up"
    ? "is-up"
    : historyTrend === "down"
      ? "is-down"
      : "is-flat";
  const sparkUp = hasHistory ? spark[spark.length - 1]! >= spark[0]! : true;
  const style = {
    ["--category-color" as string]: summary.color,
    ["--category-tint" as string]: `${summary.color}28`,
  } as CSSProperties;

  return (
    <a className="sets-v2-index-hero" href="#sets-by-category" style={style} aria-labelledby="sets-all-index-heading">
      <span className="sets-v2-index-hero-main">
        <span className="sets-v2-index-hero-kicker">Overall singles market</span>
        <span className="sets-v2-index-hero-identity">
          <span>
            <h3 id="sets-all-index-heading">All Sets Index</h3>
            <small>{summary.members.length} indexed releases</small>
          </span>
          <SetThumb
            slug={summary.leader.slug}
            code={summary.leader.code}
            color={summary.leader.color}
            fallbackImageUrl={summary.leader.representativeImage}
            fallbackImageKind={summary.leader.representativeImageKind}
            variant="hero"
            priority
          />
        </span>
        <span className="sets-v2-index-hero-value">
          <strong>{hasIndex ? fmtUsd(summary.value) : "Index unavailable"}</strong>
          {hasIndex
            ? <MetricDelta value={summary.change7d} period="7D" compact />
            : <span className="sets-v2-index-hero-pending">Pricing pending</span>}
        </span>
        <span className="sets-v2-index-hero-note">
          {hasIndex
            ? "Current value of every priced English printing in the indexed release catalog."
            : "This release catalog does not have enough live pricing for a market index yet."}
        </span>
      </span>

      <span className="sets-v2-index-hero-chart">
        <span className="sets-v2-index-hero-chart-head">
          <span>
            <strong>Weekly basket history</strong>
            <small>{history.length} stored snapshots</small>
          </span>
          <span className={historyTrendClass}>{historyTrendLabel}</span>
        </span>
        <span className="sets-v2-index-hero-plot" aria-hidden>
          {hasHistory ? <SparkSVG data={spark} up={sparkUp} w={520} h={106} dark /> : <span className="sets-v2-spark-empty" />}
        </span>
        <span className="sets-v2-index-hero-dates">
          <span>{formatShortSnapshotDate(history[0]?.date)}</span>
          <span>{formatShortSnapshotDate(history[history.length - 1]?.date)}</span>
        </span>
      </span>

      <span className="sets-v2-index-hero-stats">
        <span><small>Priced releases</small><strong>{summary.liveMembers.length} / {summary.members.length}</strong></span>
        <span><small>Priced printings</small><strong>{summary.pricedPrintings.toLocaleString()}</strong></span>
        <span><small>Catalog rows</small><strong>{summary.printings.toLocaleString()}</strong></span>
        <span><small>Pricing coverage</small><strong>{coverage == null ? "—" : `${Math.round(coverage)}%`}</strong></span>
      </span>
    </a>
  );
}

function CategoryIndexCard({
  summary,
  priority,
  href,
}: {
  summary: IndexCardSummary;
  priority: boolean;
  href: string;
}) {
  const hasIndex = summary.liveMembers.length > 0;
  const coverage = summary.printings > 0 ? (summary.pricedPrintings / summary.printings) * 100 : null;
  const knownCatalogCount = summary.members.length - summary.unknownCounts;
  const knownCatalogCoverage = summary.members.length > 0
    ? (knownCatalogCount / summary.members.length) * 100
    : 0;
  const style = {
    ["--category-color" as string]: summary.color,
    ["--category-tint" as string]: `${summary.color}18`,
  } as CSSProperties;

  return (
    <a
      className="sets-v2-category"
      style={style}
      href={href}
      aria-label={`Jump to ${summary.label} releases`}
    >
      <span className="sets-v2-category-top">
        <span className="sets-v2-category-code">{summary.shortCode}</span>
        <span>
          {summary.members.length} {summary.key === "promo_products" ? "products" : summary.members.length === 1 ? "release" : "releases"}
        </span>
      </span>
      <span className="sets-v2-category-identity">
        <span className="sets-v2-category-copy">
          <strong>{summary.label}</strong>
          <small>{CATEGORY_DESCRIPTIONS[summary.key as SetCategoryKey] ?? "Complete market overview across indexed releases."}</small>
        </span>
      </span>
      <span className="sets-v2-category-media">
        <SetThumb
          slug={summary.leader.slug}
          code={summary.leader.code}
          color={summary.leader.color}
          fallbackImageUrl={summary.leader.representativeImage}
          fallbackImageKind={summary.leader.representativeImageKind}
          variant="index"
          priority={priority}
        />
        <span className="sets-v2-category-leader">
          <small>Category leader · {summary.leader.code}</small>
          <strong>{summary.leader.name}</strong>
        </span>
      </span>
      <span className="sets-v2-category-market">
        <span>
          <strong>{hasIndex ? fmtUsd(summary.value) : `${summary.uniqueCards.toLocaleString()}+ inclusions`}</strong>
          <small>{hasIndex ? "Singles price index" : `Declared cards · ${knownCatalogCount} products counted`}</small>
        </span>
        {hasIndex ? <MetricDelta value={summary.change7d} period="7D" compact /> : <span className="sets-v2-category-catalog">Catalog only</span>}
      </span>
      <span className="sets-v2-category-foot">
        <span className="sets-v2-category-coverage-bar" aria-hidden>
          <span style={{ width: `${hasIndex ? coverage ?? 0 : knownCatalogCoverage}%` }} />
        </span>
        <span className="sets-v2-category-coverage-copy">
          <span>{hasIndex ? `${summary.pricedPrintings.toLocaleString()} / ${summary.printings.toLocaleString()} printings priced` : `${knownCatalogCount} / ${summary.members.length} product counts known`}</span>
          <strong>{hasIndex ? (coverage == null ? "—" : `${Math.round(coverage)}%`) : summary.unknownCounts > 0 ? `${summary.unknownCounts} pending` : "Complete"}</strong>
        </span>
      </span>
    </a>
  );
}

function SetIndexCard({
  set,
  rank,
  showRank,
  gameRouteSlug,
  priority = false,
}: {
  set: SetData;
  rank: number;
  showRank: boolean;
  gameRouteSlug?: string | null;
  priority?: boolean;
}) {
  const catalogProduct = set.sourceKind === "catalog_product";
  const singlesIndexed = hasLivePricing(set);
  const sealedMarket = hasSealedMarketPricing(set);
  const unpriced = !singlesIndexed && !sealedMarket;
  const type = set.type ?? classifySetType(set.code);
  const unique = uniqueCardCount(set);
  const uniqueKnown = finiteNumber(set.uniqueCards) != null;
  const printings = printingCount(set);
  const priced = pricedPrintingCount(set);
  const displayRank = showRank && singlesIndexed;
  const spark = (set.history ?? []).map((point) => point.value);
  const sparkUp = spark.length >= 2 ? spark[spark.length - 1]! >= spark[0]! : true;
  const style = {
    ["--set-card-color" as string]: set.color,
    ["--set-card-glow" as string]: `${set.color}20`,
  } as CSSProperties;

  return (
    <Link
      href={gamePath(gameRouteSlug, `/sets/${set.slug}`)}
      className="sets-v2-card"
      style={style}
      aria-label={`Open ${set.code} ${set.name} set details`}
      prefetch={false}
    >
      <span className="sets-v2-card-top">
        <span className={displayRank ? "sets-v2-card-rank" : "sets-v2-card-family"}>
          {displayRank ? `#${rank}` : SET_TYPE_LABELS[type]}
        </span>
        <span className="sets-v2-card-code">
          <span className="sets-v2-card-dot" aria-hidden />
          {set.code}
        </span>
      </span>

      <span className="sets-v2-card-title">
        <strong className="sets-v2-card-name" title={set.name}>{set.name}</strong>
        <small className="sets-v2-card-sub">
          {SET_TYPE_LABELS[type]}
          {set.language ? ` · ${set.language}` : ""}
          {set.year ? ` · ${set.year}` : ""}
        </small>
      </span>

      <span className="sets-v2-card-art">
        <SetThumb
          slug={set.slug}
          code={set.code}
          color={set.color}
          fallbackImageUrl={set.representativeImage}
          fallbackImageKind={set.representativeImageKind}
          variant="card"
          priority={priority}
        />
        {catalogProduct || unpriced ? (
          <span className="sets-v2-card-status">
            {sealedMarket ? "Sealed market" : catalogProduct ? "Catalog profile" : "Pricing pending"}
          </span>
        ) : null}
      </span>

      <span className="sets-v2-card-market">
        <span className="sets-v2-card-market-line">
          <span className="sets-v2-card-value">
            <strong>{unpriced ? (set.catalogCardCountKnown === false ? "Contents pending" : `${unique.toLocaleString()} cards`) : fmtUsd(set.price)}</strong>
            <small>{sealedMarket ? "One sealed product · TCG market" : catalogProduct ? "Official product catalog" : unpriced ? "Indexed release · pricing pending" : "Singles index · TCG market"}</small>
          </span>
          {unpriced ? <span className="sets-v2-card-catalog-tag">No price index</span> : <MetricDelta value={set.chg7d} period="7D" compact />}
        </span>

        <span className="sets-v2-card-spark" aria-hidden>
          {singlesIndexed && spark.length >= 2 ? (
            <SparkSVG data={spark} up={sparkUp} h={34} />
          ) : (
            <span className="sets-v2-spark-empty" />
          )}
        </span>

        <span className="sets-v2-card-stats">
          {catalogProduct ? (
            <>
              <span><small>Inclusions</small><strong>{set.catalogCardCountKnown === false ? "—" : unique.toLocaleString()}</strong></span>
              <span><small>Count status</small><strong>{set.catalogCardCountKnown === false ? "Pending" : "Known"}</strong></span>
              <span><small>Market</small><strong>{sealedMarket ? "Sealed" : "—"}</strong></span>
            </>
          ) : (
            <>
              <span><small>{uniqueKnown ? "Unique" : "Catalog rows"}</small><strong>{uniqueKnown ? unique.toLocaleString() : printings.toLocaleString()}</strong></span>
              <span><small>Printings</small><strong>{printings.toLocaleString()}</strong></span>
              <span><small>Priced</small><strong>{singlesIndexed ? `${priced.toLocaleString()} / ${printings.toLocaleString()}` : "—"}</strong></span>
            </>
          )}
        </span>
      </span>
    </Link>
  );
}

function CategorySetRow({
  row,
  expanded,
  gameRouteSlug,
  onExpand,
}: {
  row: CategoryRow;
  expanded: boolean;
  gameRouteSlug?: string | null;
  onExpand: () => void;
}) {
  const { summary, members, visibleMembers } = row;
  const hasIndex = summary.liveMembers.length > 0;
  const coverage = summary.printings > 0 ? (summary.pricedPrintings / summary.printings) * 100 : null;
  const headingId = `sets-${summary.key}-heading`;
  const gridId = `sets-${summary.key}-grid`;
  const style = {
    ["--category-color" as string]: summary.color,
    ["--category-tint" as string]: `${summary.color}18`,
  } as CSSProperties;

  return (
    <section
      className="sets-v2-category-row"
      id={`sets-${summary.key}`}
      aria-labelledby={headingId}
      style={style}
    >
      <div className="sets-v2-category-row-head">
        <div className="sets-v2-category-row-title">
          <span className="sets-v2-category-row-code">{SET_CATEGORY_SHORT_CODES[summary.key]}</span>
          <span>
            <span className="sets-v2-category-row-kicker">
              {row.filtered
                ? `${members.length} matching ${members.length === 1 ? "release" : "releases"}`
                : `${summary.members.length} ${summary.members.length === 1 ? "release" : "releases"}${hasIndex && coverage != null ? ` · ${Math.round(coverage)}% priced` : ""}`}
            </span>
            <h3 id={headingId}>{summary.label}</h3>
            <p>{CATEGORY_DESCRIPTIONS[summary.key]}</p>
          </span>
        </div>

        <div className="sets-v2-category-row-market">
          {hasIndex ? (
            <span className="sets-v2-category-row-index">
              <span>
                <small>Category index</small>
                <strong>{fmtUsd(summary.value)}</strong>
              </span>
              <MetricDelta value={summary.change7d} period="7D" compact />
            </span>
          ) : (
            <span className="sets-v2-category-catalog">Catalog only · no price index</span>
          )}
          {!row.filtered && (expanded || members.length > visibleMembers.length) ? (
            <button
              type="button"
              className="sets-v2-category-row-expand"
              onClick={onExpand}
              aria-expanded={expanded}
              aria-controls={gridId}
            >
              {expanded ? "Show fewer" : `View all ${members.length}`} <span aria-hidden>{expanded ? "↑" : "→"}</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="sets-v2-category-row-grid" id={gridId}>
        {visibleMembers.map((set, index) => (
          <SetIndexCard
            key={`${set.slug}:${set.code}`}
            set={set}
            rank={index + 1}
            showRank={false}
            gameRouteSlug={gameRouteSlug}
          />
        ))}
      </div>
    </section>
  );
}

export default function SetsClient({
  initialSets,
  gameRouteSlug,
  gameName = "One Piece TCG",
  loadError = null,
}: {
  initialSets: SetData[];
  gameRouteSlug?: string | null;
  gameName?: string;
  loadError?: string | null;
}) {
  const [yearFilter, setYearFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("price");
  const [dir, setDir] = useState<SortDir>("desc");
  const [expandedCategories, setExpandedCategories] = useState<SetCategoryKey[]>([]);
  const sets = initialSets;

  const categorySummaries = useMemo<CategorySummary[]>(() => {
    return SET_CATEGORY_ORDER.flatMap((key) => {
      const members = sets.filter((set) => categoryForSet(set) === key);
      if (members.length === 0) return [];
      const liveMembers = members.filter(hasLivePricing);
      const leaderPool = liveMembers.length > 0 ? liveMembers : members;
      const leader = [...leaderPool].sort((a, b) => {
        if (liveMembers.length > 0) return (finiteNumber(b.price) ?? 0) - (finiteNumber(a.price) ?? 0);
        return uniqueCardCount(b) - uniqueCardCount(a);
      })[0]!;
      return [{
        key,
        label: categoryLabel(key, members),
        members,
        liveMembers,
        leader,
        value: liveMembers.reduce((sum, set) => sum + (finiteNumber(set.price) ?? 0), 0),
        change7d: weightedChange(liveMembers, "chg7d"),
        change30d: weightedChange(liveMembers, "chg30d"),
        uniqueCards: members.reduce((sum, set) => sum + uniqueCardCount(set), 0),
        printings: members.reduce((sum, set) => sum + printingCount(set), 0),
        pricedPrintings: liveMembers.reduce((sum, set) => sum + pricedPrintingCount(set), 0),
        unknownCounts: members.filter((set) => set.catalogCardCountKnown === false).length,
        history: aggregateHistory(liveMembers),
        color: CATEGORY_COLORS[key],
      }];
    });
  }, [sets]);

  const indexedReleases = useMemo(
    () => sets.filter((set) => set.sourceKind !== "catalog_product"),
    [sets]
  );
  const liveSets = useMemo(() => indexedReleases.filter(hasLivePricing), [indexedReleases]);
  const totalValue = useMemo(
    () => liveSets.reduce((sum, set) => sum + (finiteNumber(set.price) ?? 0), 0),
    [liveSets]
  );
  const totalUnique = useMemo(
    () => indexedReleases.reduce((sum, set) => sum + uniqueCardCount(set), 0),
    [indexedReleases]
  );
  const totalPrintings = useMemo(
    () => indexedReleases.reduce((sum, set) => sum + printingCount(set), 0),
    [indexedReleases]
  );
  const totalPriced = useMemo(
    () => liveSets.reduce((sum, set) => sum + pricedPrintingCount(set), 0),
    [liveSets]
  );
  const latestSnapshot = useMemo(() => {
    const dates = sets.flatMap((set) => (set.history ?? []).map((point) => point.date));
    return dates.sort((a, b) => b.localeCompare(a))[0] ?? null;
  }, [sets]);
  const years = useMemo(() => {
    const values = new Set<number>();
    for (const set of sets) if (set.year) values.add(set.year);
    return Array.from(values).sort((a, b) => b - a);
  }, [sets]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return sets.filter((set) => {
      if (yearFilter !== "all" && String(set.year) !== yearFilter) return false;
      if (!query) return true;
      return [set.code, set.name, set.language, SET_TYPE_LABELS[set.type ?? classifySetType(set.code)]]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(query));
    });
  }, [sets, yearFilter, search]);

  const sorted = useMemo(() => {
    const multiplier = dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort === "code") return a.code.localeCompare(b.code, undefined, { numeric: true }) * multiplier;
      if (sort === "name") return a.name.localeCompare(b.name) * multiplier;
      if (sort === "uniqueCards") {
        return ((uniqueCardCount(a) - uniqueCardCount(b)) * multiplier) || a.code.localeCompare(b.code, undefined, { numeric: true });
      }
      const aValue = hasLivePricing(a) ? finiteNumber(a[sort]) : null;
      const bValue = hasLivePricing(b) ? finiteNumber(b[sort]) : null;
      if (aValue == null && bValue == null) return a.code.localeCompare(b.code, undefined, { numeric: true });
      if (aValue == null) return 1;
      if (bValue == null) return -1;
      return ((aValue - bValue) * multiplier) || a.code.localeCompare(b.code, undefined, { numeric: true });
    });
  }, [filtered, sort, dir]);

  const overallIndexSummary = useMemo<IndexCardSummary | null>(() => {
    const leaderPool = liveSets.length > 0 ? liveSets : indexedReleases;
    const leader = [...leaderPool].sort((a, b) => (
      (finiteNumber(b.price) ?? 0) - (finiteNumber(a.price) ?? 0)
      || uniqueCardCount(b) - uniqueCardCount(a)
    ))[0];
    if (!leader) return null;

    return {
      key: "all",
      shortCode: "MARKET",
      label: "All Sets Index",
      members: indexedReleases,
      liveMembers: liveSets,
      leader,
      value: totalValue,
      change7d: weightedChange(liveSets, "chg7d"),
      change30d: weightedChange(liveSets, "chg30d"),
      uniqueCards: totalUnique,
      printings: totalPrintings,
      pricedPrintings: totalPriced,
      unknownCounts: 0,
      history: aggregateHistory(liveSets),
      color: "#FF4936",
    };
  }, [indexedReleases, liveSets, totalPriced, totalPrintings, totalUnique, totalValue]);

  const familyIndexCards = useMemo<IndexCardSummary[]>(() => (
    categorySummaries.map((summary) => ({
      ...summary,
      shortCode: SET_CATEGORY_SHORT_CODES[summary.key],
    }))
  ), [categorySummaries]);

  const categoryRows = useMemo<CategoryRow[]>(() => {
    const showEveryMatch = yearFilter !== "all" || search.trim().length > 0;
    return categorySummaries.flatMap((summary) => {
      const members = sorted.filter((set) => categoryForSet(set) === summary.key);
      if (members.length === 0) return [];
      const expanded = expandedCategories.includes(summary.key);
      return [{
        summary,
        members,
        visibleMembers: showEveryMatch || expanded ? members : members.slice(0, 4),
        filtered: showEveryMatch,
      }];
    });
  }, [categorySummaries, expandedCategories, search, sorted, yearFilter]);

  const hasActiveFilters = yearFilter !== "all" || search.trim().length > 0;

  function clearFilters() {
    setYearFilter("all");
    setSearch("");
  }

  function toggleCategory(key: SetCategoryKey) {
    setExpandedCategories((current) => (
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    ));
  }

  return (
    <section className="sets-v2-page">
      <nav className="sets-v2-breadcrumb" aria-label="Breadcrumb">
        <Link href={gamePath(gameRouteSlug)} prefetch={false}>{gameName}</Link>
        <span aria-hidden>›</span>
        <span aria-current="page">Sets</span>
      </nav>

      <header className="sets-v2-head">
        <div>
          <div className="sets-v2-head-eyebrow">Release intelligence</div>
          <h1 className="sets-v2-head-title">Explore <span>Sets</span></h1>
          <p className="sets-v2-head-sub">
            Compare release families, see where value is concentrated, and open any set for its card-level breakdown.
          </p>
        </div>
        <div className="sets-v2-head-meta">
          <span className="sets-v2-live-dot" aria-hidden /> Pricing via <strong>JustTCG</strong>
          <br />
          {formatSnapshotDate(latestSnapshot)}
        </div>
      </header>

      {overallIndexSummary || familyIndexCards.length > 0 ? (
        <section className="sets-v2-categories" aria-labelledby="sets-category-heading">
          <div className="sets-v2-section-head">
            <div>
              <span className="sets-v2-section-kicker">Market at a glance</span>
              <h2 id="sets-category-heading">Set index overview</h2>
            </div>
            <p>One market headline, followed by a visual snapshot of every release family.</p>
          </div>
          {overallIndexSummary ? <SetIndexHero summary={overallIndexSummary} /> : null}
          <div className="sets-v2-category-grid" data-count={familyIndexCards.length}>
            {familyIndexCards.map((summary, index) => (
              <CategoryIndexCard
                key={summary.key}
                summary={summary}
                priority={index < 2}
                href={`#sets-${summary.key}`}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="sets-v2-browser" id="sets-by-category" aria-labelledby="sets-browser-heading">
        <div className="sets-v2-section-head sets-v2-browser-head">
          <div>
            <span className="sets-v2-section-kicker">Market by release family</span>
            <h2 id="sets-browser-heading">Sets by category</h2>
          </div>
          <p>Each row surfaces its four leading releases. Expand any category for the complete set library.</p>
        </div>

        <div className="sets-v2-toolbar">
          <div className="sets-v2-toolbar-controls">
            <label className="sets-v2-search">
              <span className="sr-only">Search sets</span>
              <input
                type="search"
                placeholder="Search name, code, or language"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {years.length > 0 ? (
              <label className="sets-v2-select-label">
                <span>Year</span>
                <select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} aria-label="Filter sets by year">
                  <option value="all">All years</option>
                  {years.map((year) => <option key={year} value={String(year)}>{year}</option>)}
                </select>
              </label>
            ) : null}
            <label className="sets-v2-select-label">
              <span>Sort</span>
              <select
                value={`${sort}:${dir}`}
                onChange={(event) => {
                  const [nextSort, nextDir] = event.target.value.split(":") as [SortKey, SortDir];
                  setSort(nextSort);
                  setDir(nextDir);
                }}
                aria-label="Sort sets"
              >
                <option value="price:desc">Highest index</option>
                <option value="chg7d:desc">Best 7D change</option>
                <option value="chg30d:desc">Best 30D change</option>
                <option value="uniqueCards:desc">Largest catalog</option>
                <option value="code:asc">Set code</option>
                <option value="name:asc">Set name</option>
              </select>
            </label>
          </div>
        </div>

        <div className="sets-v2-result-bar" aria-live="polite">
          <span>
            <strong>{sorted.length}</strong> {sorted.length === 1 ? "release" : "releases"}
            {categoryRows.length > 0 ? ` across ${categoryRows.length} ${categoryRows.length === 1 ? "category" : "categories"}` : ""}
          </span>
          {hasActiveFilters ? <button type="button" onClick={clearFilters}>Clear filters ×</button> : <span>Top four shown per category · expand a row to see all</span>}
        </div>

        {sorted.length === 0 ? (
          <div className="sets-v2-empty">
            <strong>No releases match these filters.</strong>
            <span>Try a broader category, another year, or clear the search.</span>
            <button type="button" onClick={clearFilters}>Clear all filters</button>
          </div>
        ) : (
          <div className="sets-v2-category-rows">
            {categoryRows.map((row) => (
              <CategorySetRow
                key={row.summary.key}
                row={row}
                expanded={expandedCategories.includes(row.summary.key)}
                gameRouteSlug={gameRouteSlug}
                onExpand={() => toggleCategory(row.summary.key)}
              />
            ))}
          </div>
        )}
      </section>

      <details className="sets-v2-methodology">
        <summary>How the set index and counts work</summary>
        <div>
          <p><strong>Singles index</strong> is the sum of current TCG market prices for every priced printing in a release. It is a comparable basket, not sealed-box value or market capitalization.</p>
          <p>When available, <strong>unique cards</strong> collapses variants that share a printed card number. Otherwise the interface labels the source count as <strong>catalog rows</strong>. Printings include alternate art and other catalog variants; priced coverage shows how many rows currently have market data.</p>
          <p>History charts use stored weekly set-index snapshots. Sealed promotional-product prices are labeled separately and never enter the singles index.</p>
        </div>
      </details>

      {loadError ? <p className="sets-v2-load-error">{loadError}</p> : null}
    </section>
  );
}
