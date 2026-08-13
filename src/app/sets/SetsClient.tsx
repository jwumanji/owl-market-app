"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type CSSProperties } from "react";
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

const CATEGORY_COLORS: Record<SetCategoryKey, string> = {
  booster: "#E89512",
  extra_premium: "#8A63D2",
  starter: "#1F6F9F",
  promo_cards: "#D95D96",
  promo_products: "#D9633B",
  organized: "#2D9961",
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
  return !isCatalogOnly(set) && (finiteNumber(set.price) ?? 0) > 0;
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

function SparkSVG({ data, up, w = 260, h = 40 }: { data: number[]; up: boolean; w?: number; h?: number }) {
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
  const stroke = up ? "#2D9961" : "#B83232";
  const fill = up ? "rgba(45,153,97,0.14)" : "rgba(184,50,50,0.10)";

  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="presentation" focusable="false">
      <polygon points={area} fill={fill} />
      <polyline points={line} fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.7" fill={stroke} />
    </svg>
  );
}

function CategoryIndexCard({
  summary,
  active,
  priority,
  onSelect,
}: {
  summary: CategorySummary;
  active: boolean;
  priority: boolean;
  onSelect: () => void;
}) {
  const hasIndex = summary.liveMembers.length > 0;
  const coverage = summary.printings > 0 ? (summary.pricedPrintings / summary.printings) * 100 : null;
  const spark = summary.history.map((point) => point.value);
  const style = {
    ["--category-color" as string]: summary.color,
    ["--category-tint" as string]: `${summary.color}18`,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`sets-v2-category${active ? " active" : ""}`}
      style={style}
      onClick={onSelect}
      aria-pressed={active}
    >
      <span className="sets-v2-category-top">
        <span className="sets-v2-category-code">{SET_CATEGORY_SHORT_CODES[summary.key]}</span>
        <span>{summary.members.length} {summary.members.length === 1 ? "release" : "releases"}</span>
      </span>
      <span className="sets-v2-category-identity">
        <span className="sets-v2-category-copy">
          <strong>{summary.label}</strong>
          <small>{summary.leader.name}</small>
        </span>
        <SetThumb
          slug={summary.leader.slug}
          code={summary.leader.code}
          color={summary.leader.color}
          fallbackImageUrl={summary.leader.representativeImage}
          fallbackImageKind={summary.leader.representativeImageKind}
          variant="category"
          priority={priority}
        />
      </span>
      <span className="sets-v2-category-market">
        <span>
          <strong>{hasIndex ? fmtUsd(summary.value) : `${summary.uniqueCards.toLocaleString()} cards`}</strong>
          <small>{hasIndex ? "Singles index" : summary.unknownCounts > 0 ? "Known catalog contents" : "Catalog contents"}</small>
        </span>
        {hasIndex ? <MetricDelta value={summary.change7d} period="7D" compact /> : <span className="sets-v2-category-catalog">Catalog only</span>}
      </span>
      <span className="sets-v2-category-spark" aria-hidden>
        {hasIndex && spark.length >= 2 ? (
          <SparkSVG data={spark} up={(summary.change30d ?? summary.change7d ?? 0) >= 0} h={34} />
        ) : (
          <span className="sets-v2-spark-empty" />
        )}
      </span>
      <span className="sets-v2-category-foot">
        <span>{summary.uniqueCards.toLocaleString()} unique cards</span>
        <span>{hasIndex ? (coverage == null ? "No pricing" : `${Math.round(coverage)}% priced`) : "No price index"}</span>
      </span>
    </button>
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
  const catalogOnly = isCatalogOnly(set);
  const type = set.type ?? classifySetType(set.code);
  const unique = uniqueCardCount(set);
  const printings = printingCount(set);
  const priced = pricedPrintingCount(set);
  const historySpark = (set.history ?? []).map((point) => point.value);
  const spark = historySpark.length >= 2 ? historySpark : set.spark;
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
        <span className={showRank ? "sets-v2-card-rank" : "sets-v2-card-family"}>
          {showRank ? `#${rank}` : SET_TYPE_LABELS[type]}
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
        />
        {catalogOnly ? <span className="sets-v2-card-status">Catalog profile</span> : null}
      </span>

      <span className="sets-v2-card-market">
        <span className="sets-v2-card-market-line">
          <span className="sets-v2-card-value">
            <strong>{catalogOnly ? (set.catalogCardCountKnown === false ? "Contents pending" : `${unique.toLocaleString()} cards`) : fmtUsd(set.price)}</strong>
            <small>{catalogOnly ? "Official product catalog" : "Singles index · TCG market"}</small>
          </span>
          {catalogOnly ? <span className="sets-v2-card-catalog-tag">No price index</span> : <MetricDelta value={set.chg7d} period="7D" compact />}
        </span>

        <span className="sets-v2-card-spark" aria-hidden>
          {!catalogOnly && spark.length >= 2 ? (
            <SparkSVG data={spark} up={(set.chg30d ?? set.chg7d ?? 0) >= 0} h={34} />
          ) : (
            <span className="sets-v2-spark-empty" />
          )}
        </span>

        <span className="sets-v2-card-stats">
          <span><small>Unique</small><strong>{set.catalogCardCountKnown === false ? "—" : unique.toLocaleString()}</strong></span>
          <span><small>Printings</small><strong>{set.catalogCardCountKnown === false ? "—" : printings.toLocaleString()}</strong></span>
          <span><small>Priced</small><strong>{catalogOnly ? "—" : `${priced.toLocaleString()} / ${printings.toLocaleString()}`}</strong></span>
        </span>
      </span>
    </Link>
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
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("price");
  const [dir, setDir] = useState<SortDir>("desc");
  const browseRef = useRef<HTMLElement>(null);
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
        color: leader.color || CATEGORY_COLORS[key],
      }];
    });
  }, [sets]);

  const catalogProducts = useMemo(
    () => sets.filter((set) => Boolean(set.officialUrl) && isCatalogOnly(set)),
    [sets]
  );
  const indexedReleases = useMemo(
    () => sets.filter((set) => !catalogProducts.includes(set)),
    [sets, catalogProducts]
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
      if (categoryFilter !== "all" && categoryForSet(set) !== categoryFilter) return false;
      if (yearFilter !== "all" && String(set.year) !== yearFilter) return false;
      if (!query) return true;
      return [set.code, set.name, set.language, SET_TYPE_LABELS[set.type ?? classifySetType(set.code)]]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(query));
    });
  }, [sets, categoryFilter, yearFilter, search]);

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
  const hasActiveFilters = categoryFilter !== "all" || yearFilter !== "all" || search.trim().length > 0;
  const showRank = sort !== "code" && sort !== "name";
  const coverage = totalPrintings > 0 ? (totalPriced / totalPrintings) * 100 : null;

  function selectCategory(key: SetCategoryKey) {
    setCategoryFilter((current) => current === key ? "all" : key);
    requestAnimationFrame(() => browseRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function clearFilters() {
    setCategoryFilter("all");
    setYearFilter("all");
    setSearch("");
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

      <section className="sets-v2-overview" aria-labelledby="sets-market-overview">
        <div className="sets-v2-overview-primary">
          <span className="sets-v2-section-kicker" id="sets-market-overview">All indexed releases</span>
          <div className="sets-v2-overview-value-row">
            <strong>{fmtUsd(totalValue)}</strong>
            <MetricDelta value={weightedChange(liveSets, "chg7d")} period="7D" />
          </div>
          <p>Current TCG market value of every priced English printing in the indexed release catalog.</p>
        </div>
        <div className="sets-v2-overview-stats">
          <div><span>Indexed releases</span><strong>{indexedReleases.length}</strong><small>{liveSets.length} with prices</small></div>
          <div><span>Unique cards</span><strong>{totalUnique.toLocaleString()}</strong><small>Variants collapsed</small></div>
          <div><span>Printings</span><strong>{totalPrintings.toLocaleString()}</strong><small>{totalPriced.toLocaleString()} priced</small></div>
          <div><span>Price coverage</span><strong>{coverage == null ? "—" : `${Math.round(coverage)}%`}</strong><small>{catalogProducts.length} catalog products separate</small></div>
        </div>
      </section>

      {categorySummaries.length > 0 ? (
        <section className="sets-v2-categories" aria-labelledby="sets-category-heading">
          <div className="sets-v2-section-head">
            <div>
              <span className="sets-v2-section-kicker">Quick snapshot</span>
              <h2 id="sets-category-heading">Browse by category</h2>
            </div>
            <p>Each live category rolls up its sets into one comparable singles index.</p>
          </div>
          <div className="sets-v2-category-grid">
            {categorySummaries.map((summary, index) => (
              <CategoryIndexCard
                key={summary.key}
                summary={summary}
                active={categoryFilter === summary.key}
                priority={index < 2}
                onSelect={() => selectCategory(summary.key)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="sets-v2-browser" ref={browseRef} aria-labelledby="sets-browser-heading">
        <div className="sets-v2-section-head sets-v2-browser-head">
          <div>
            <span className="sets-v2-section-kicker">Release directory</span>
            <h2 id="sets-browser-heading">All releases</h2>
          </div>
          <p>Use the artwork, set code, and coverage stats to orient before opening a release.</p>
        </div>

        <div className="sets-v2-toolbar">
          <div className="sets-v2-f-group" aria-label="Filter by release category">
            <button
              type="button"
              className={`sets-v2-f-tab ${categoryFilter === "all" ? "on" : ""}`}
              onClick={() => setCategoryFilter("all")}
              aria-pressed={categoryFilter === "all"}
            >
              All <span>{sets.length}</span>
            </button>
            {categorySummaries.map((summary) => (
              <button
                key={summary.key}
                type="button"
                className={`sets-v2-f-tab ${categoryFilter === summary.key ? "on" : ""}`}
                onClick={() => setCategoryFilter(summary.key)}
                aria-pressed={categoryFilter === summary.key}
              >
                {summary.label} <span>{summary.members.length}</span>
              </button>
            ))}
          </div>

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
                <option value="uniqueCards:desc">Most unique cards</option>
                <option value="code:asc">Set code</option>
                <option value="name:asc">Set name</option>
              </select>
            </label>
          </div>
        </div>

        <div className="sets-v2-result-bar" aria-live="polite">
          <span><strong>{sorted.length}</strong> {sorted.length === 1 ? "release" : "releases"}</span>
          {hasActiveFilters ? <button type="button" onClick={clearFilters}>Clear filters ×</button> : <span>Market releases and official catalog products</span>}
        </div>

        {sorted.length === 0 ? (
          <div className="sets-v2-empty">
            <strong>No releases match these filters.</strong>
            <span>Try a broader category, another year, or clear the search.</span>
            <button type="button" onClick={clearFilters}>Clear all filters</button>
          </div>
        ) : (
          <div className="sets-v2-card-grid">
            {sorted.map((set, index) => (
              <SetIndexCard
                key={`${set.slug}:${set.code}`}
                set={set}
                rank={index + 1}
                showRank={showRank}
                gameRouteSlug={gameRouteSlug}
              />
            ))}
          </div>
        )}
      </section>

      <details className="sets-v2-methodology">
        <summary>How the set index and counts work</summary>
        <div>
          <p><strong>Singles index</strong> is the sum of current TCG market prices for every priced printing in a release. It is a comparable basket, not sealed-box value or market capitalization.</p>
          <p><strong>Unique cards</strong> collapses variants that share a printed card number. <strong>Printings</strong> includes alternate art and other catalog variants; priced coverage shows how many of those rows currently have market data.</p>
          <p>Category sparklines use stored weekly set-index snapshots. Official promotional products without reliable price membership stay clearly separated as catalog profiles.</p>
        </div>
      </details>

      {loadError ? <p className="sets-v2-load-error">{loadError}</p> : null}
    </section>
  );
}
