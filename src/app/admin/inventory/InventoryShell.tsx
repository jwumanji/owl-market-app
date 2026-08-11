"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import InventoryTabs, { InventoryRow } from "./InventoryTabs";
import type { InventoryBundleSummary } from "../bundles/bundle-types";
import type { CustomerOrderSummary } from "../orders/order-types";
import { DEFAULT_PUBLIC_GAME_DB_SLUG } from "@/lib/game-scope";

type InventoryStatus = "new" | "grading" | "sale" | "ship" | "sold";
type StatusFilter = InventoryStatus | "all";
type StatusQuantityItem = Pick<InventoryRow, "status" | "quantity">;

const STATUS_LABELS: Record<InventoryStatus, string> = {
  new: "New",
  grading: "Grading",
  sale: "For Sale",
  ship: "Need Shipping",
  sold: "Sold",
};

function emptyStatusQuantities(): Record<InventoryStatus, number> {
  return { new: 0, grading: 0, sale: 0, ship: 0, sold: 0 };
}

function statusQuantitiesForItems(items: StatusQuantityItem[]) {
  return items.reduce((quantities, item) => {
    quantities[item.status] += item.quantity;
    return quantities;
  }, emptyStatusQuantities());
}

export function applyStatusQuantityDeltas(
  initialQuantities: Record<InventoryStatus, number>,
  initialItems: StatusQuantityItem[],
  currentItems: StatusQuantityItem[]
) {
  const next = { ...initialQuantities };
  for (const item of initialItems) next[item.status] -= item.quantity;
  for (const item of currentItems) next[item.status] += item.quantity;

  for (const status of Object.keys(next) as InventoryStatus[]) {
    next[status] = Math.max(0, next[status]);
  }
  return next;
}

function countPsa10Candidates(items: InventoryRow[]) {
  return items.filter((item) => item.centering_ceiling === "PSA_10").length;
}

function countStandaloneShippingItems(items: InventoryRow[], openOrderItemIds: Set<string>) {
  return items.filter((item) => item.status === "ship" && !openOrderItemIds.has(item.id)).length;
}

export default function InventoryShell({
  items,
  orders = [],
  ordersError = null,
  bundles = [],
  bundlesError = null,
  initialStatusFilter = "all",
  initialPsa10CandidatesOnly = false,
  gameSlug = DEFAULT_PUBLIC_GAME_DB_SLUG,
  statusQuantities,
  psa10CandidateCount: initialPsa10CandidateCount,
  standaloneShippingItemCount: initialStandaloneShippingItemCount,
  openShippingOrderCount: initialOpenShippingOrderCount,
  shippedOrderCount: initialShippedOrderCount,
  currentPage = 1,
  pageSize = 100,
  totalItems = items.length,
  totalPages = 1,
}: {
  items: InventoryRow[];
  orders?: CustomerOrderSummary[];
  ordersError?: string | null;
  bundles?: InventoryBundleSummary[];
  bundlesError?: string | null;
  initialStatusFilter?: StatusFilter;
  initialPsa10CandidatesOnly?: boolean;
  gameSlug?: string;
  statusQuantities?: Record<InventoryStatus, number>;
  psa10CandidateCount?: number;
  standaloneShippingItemCount?: number;
  openShippingOrderCount?: number;
  shippedOrderCount?: number;
  currentPage?: number;
  pageSize?: number;
  totalItems?: number;
  totalPages?: number;
}) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatusFilter);
  const [psa10CandidatesOnly, setPsa10CandidatesOnly] = useState(initialPsa10CandidatesOnly);
  const [liveItems, setLiveItems] = useState(items);
  const [liveOrders, setLiveOrders] = useState(orders);
  const [liveBundles, setLiveBundles] = useState(bundles);
  const initialOpenOrders = useMemo(() => orders.filter((order) => !order.marked_shipped), [orders]);
  const initialShippedOrders = useMemo(() => orders.filter((order) => order.marked_shipped), [orders]);
  const openOrders = useMemo(() => liveOrders.filter((order) => !order.marked_shipped), [liveOrders]);
  const shippedOrders = useMemo(() => liveOrders.filter((order) => order.marked_shipped), [liveOrders]);
  const initialOpenOrderItemIds = useMemo(
    () => new Set(initialOpenOrders.flatMap((order) => order.inventory_item_ids)),
    [initialOpenOrders]
  );
  const openOrderItemIds = useMemo(
    () => new Set(openOrders.flatMap((order) => order.inventory_item_ids)),
    [openOrders]
  );

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  useEffect(() => {
    setPsa10CandidatesOnly(initialPsa10CandidatesOnly);
  }, [initialPsa10CandidatesOnly]);

  useEffect(() => {
    setLiveItems(items);
  }, [items]);

  useEffect(() => {
    setLiveOrders(orders);
  }, [orders]);

  useEffect(() => {
    setLiveBundles(bundles);
  }, [bundles]);

  const byStatus = useMemo(() => {
    if (!statusQuantities) return statusQuantitiesForItems(liveItems);
    return applyStatusQuantityDeltas(statusQuantities, items, liveItems);
  }, [items, liveItems, statusQuantities]);
  const standaloneShippingItemCount = useMemo(() => {
    const initialPageCount = countStandaloneShippingItems(items, initialOpenOrderItemIds);
    const currentPageCount = countStandaloneShippingItems(liveItems, openOrderItemIds);
    if (initialStandaloneShippingItemCount === undefined) return currentPageCount;
    return Math.max(0, initialStandaloneShippingItemCount + currentPageCount - initialPageCount);
  }, [initialOpenOrderItemIds, initialStandaloneShippingItemCount, items, liveItems, openOrderItemIds]);
  const openShippingOrderCount = Math.max(
    0,
    (initialOpenShippingOrderCount ?? initialOpenOrders.length) + openOrders.length - initialOpenOrders.length
  );
  const shippedOrderCount = Math.max(
    0,
    (initialShippedOrderCount ?? initialShippedOrders.length) + shippedOrders.length - initialShippedOrders.length
  );
  const psa10CandidateCount = useMemo(() => {
    const initialPageCount = countPsa10Candidates(items);
    const currentPageCount = countPsa10Candidates(liveItems);
    if (initialPsa10CandidateCount === undefined) return currentPageCount;
    return Math.max(0, initialPsa10CandidateCount + currentPageCount - initialPageCount);
  }, [initialPsa10CandidateCount, items, liveItems]);

  function setPsa10CandidateFilter(next: boolean) {
    setPsa10CandidatesOnly(next);

    const params = new URLSearchParams(window.location.search);
    if (next) {
      params.set("centering", "psa10");
    } else {
      params.delete("centering");
    }

    if (statusFilter === "all") {
      params.delete("status");
    } else {
      params.set("status", statusFilter);
    }
    params.delete("page");

    const query = params.toString();
    router.push(query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }

  function setStatusFilterAndNavigate(next: StatusFilter) {
    setStatusFilter(next);
    const params = new URLSearchParams(window.location.search);
    if (next === "all") {
      params.delete("status");
    } else {
      params.set("status", next);
    }
    params.delete("page");
    const query = params.toString();
    router.push(query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }

  function goToPage(page: number) {
    const nextPage = Math.min(totalPages, Math.max(1, page));
    const params = new URLSearchParams(window.location.search);
    if (nextPage === 1) {
      params.delete("page");
    } else {
      params.set("page", String(nextPage));
    }
    const query = params.toString();
    router.push(query ? `${window.location.pathname}?${query}` : window.location.pathname);
  }

  const firstShownItem = totalItems === 0 || items.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const lastShownItem = firstShownItem === 0 ? 0 : Math.min(totalItems, firstShownItem + items.length - 1);

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        {(Object.keys(STATUS_LABELS) as InventoryStatus[]).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilterAndNavigate(statusFilter === status ? "all" : status)}
            className={`admin-scard${statusFilter === status ? " active" : ""}`}
          >
            <div className="slbl">{STATUS_LABELS[status]}</div>
            {status === "ship" ? (
              <>
                <div className="mt-auto font-grotesk text-2xl font-bold text-coral">
                  {openShippingOrderCount} Open Orders
                </div>
                <div className="mt-1 font-grotesk text-base font-bold text-ink-2">
                  {standaloneShippingItemCount} Standalone Item{standaloneShippingItemCount === 1 ? "" : "s"}
                </div>
                <div className="mt-1 font-grotesk text-base font-bold text-ink-2">
                  {byStatus.ship} Cards
                </div>
              </>
            ) : (
              <>
                <div className="snum">{byStatus[status]}</div>
                {status === "sold" && <div className="ssub">{shippedOrderCount} Orders</div>}
              </>
            )}
          </button>
        ))}
      </div>

      {psa10CandidatesOnly && (
        <div className="mb-4 inline-flex flex-wrap items-center gap-2 rounded-md border border-gain-2/50 bg-[#DCF1E6] px-3 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-gain-2">
          <span>
            {psa10CandidateCount} PSA 10 centering candidate{psa10CandidateCount === 1 ? "" : "s"} across this game
          </span>
          <button
            type="button"
            aria-pressed={psa10CandidatesOnly}
            onClick={() => setPsa10CandidateFilter(false)}
            className="rounded border border-gain-2/50 px-2 py-1 text-[11px] transition-colors hover:bg-[#C8EBD6]"
          >
            Clear
          </button>
        </div>
      )}

      <InventoryTabs
        items={items}
        orders={liveOrders}
        ordersError={ordersError}
        bundles={liveBundles}
        bundlesError={bundlesError}
        onItemsChange={setLiveItems}
        onOrdersChange={setLiveOrders}
        onBundlesChange={setLiveBundles}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilterAndNavigate}
        psa10CandidatesOnly={psa10CandidatesOnly}
        gameSlug={gameSlug}
      />

      {(totalPages > 1 || currentPage > 1) && (
        <nav className="mt-5 flex flex-wrap items-center justify-between gap-3" aria-label="Inventory pages">
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-2">
            Showing {firstShownItem}-{lastShownItem} of {totalItems}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              className="rounded-c-sm border-[1.5px] border-ink bg-bg-2 px-3 py-2 font-mono text-xs font-bold uppercase text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <span className="px-2 font-mono text-xs font-bold text-ink-2">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
              className="rounded-c-sm border-[1.5px] border-ink bg-bg-2 px-3 py-2 font-mono text-xs font-bold uppercase text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </nav>
      )}
    </>
  );
}
