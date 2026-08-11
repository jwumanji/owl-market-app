import Link from "next/link";
import { redirect } from "next/navigation";
import { gamePath } from "@/lib/game-routes";
import {
  publicOnlyForCatalogPreview,
  resolveGameScope,
  type GameScope,
} from "@/lib/game-scope";
import { LORCANA_ROUTE_SLUG } from "@/lib/games/lorcana";
import {
  cachedPublicData,
  CATALOG_DATA_TTL_SECONDS,
  publicDataCacheKey,
} from "@/lib/public-data-cache";
import {
  loadLorcanaFranchiseSummaryFallbackRows,
  type PublicFranchiseSummaryRow,
} from "@/lib/public-page-summaries";
import { publicGameStaticParams } from "@/lib/static-game-params";
import { createCachedServiceClient } from "@/lib/supabase-server";
import { isMissingPostgrestRpcError } from "@/lib/supabase-rpc-errors";
import "../catalog/catalog.css";
import "./franchises.css";

export const revalidate = 3600;

export function generateStaticParams() {
  return publicGameStaticParams();
}

type Franchise = {
  name: string;
  cardCount: number;
};

type FranchiseData =
  | {
      ok: true;
      game: GameScope;
      franchises: Franchise[];
      totalCards: number;
    }
  | {
      ok: false;
      gameName: string;
      message: string;
    };

async function loadFranchisesUncached(gameRouteSlug: string): Promise<FranchiseData> {
  try {
    const supabase = createCachedServiceClient(CATALOG_DATA_TTL_SECONDS);
    const gameResult = await resolveGameScope(supabase, gameRouteSlug, {
      defaultToOnePiece: false,
      publicOnly: publicOnlyForCatalogPreview(),
    });

    if (gameResult.error) {
      return {
        ok: false,
        gameName: gameRouteSlug,
        message: gameResult.error.message,
      };
    }

    const { data, error } = await supabase.rpc("get_public_lorcana_franchise_summaries", {
      p_game_id: gameResult.game.id,
    });

    let rows: PublicFranchiseSummaryRow[];
    if (error) {
      if (!isMissingPostgrestRpcError(
        error,
        "get_public_lorcana_franchise_summaries"
      )) {
        return {
          ok: false,
          gameName: gameResult.game.name,
          message: error.message,
        };
      }
      rows = await loadLorcanaFranchiseSummaryFallbackRows(supabase, gameResult.game.id);
    } else {
      rows = (data ?? []) as unknown as PublicFranchiseSummaryRow[];
    }

    const franchises = rows.flatMap((row): Franchise[] => {
      const name = row.name?.trim();
      const parsedCount = Number(row.card_count);
      if (!name || !Number.isFinite(parsedCount) || parsedCount < 1) return [];
      return [{ name, cardCount: parsedCount }];
    });

    return {
      ok: true,
      game: gameResult.game,
      franchises,
      totalCards: franchises.reduce((sum, franchise) => sum + franchise.cardCount, 0),
    };
  } catch (error) {
    return {
      ok: false,
      gameName: gameRouteSlug,
      message: error instanceof Error ? error.message : "Unable to load franchises.",
    };
  }
}

function loadFranchises(gameRouteSlug: string) {
  return cachedPublicData(
    publicDataCacheKey("lorcana-franchise-index-v2-summary", gameRouteSlug),
    () => loadFranchisesUncached(gameRouteSlug),
    CATALOG_DATA_TTL_SECONDS
  );
}

export async function generateMetadata() {
  return {
    title: "Lorcana franchises - Moon Market",
    description: "Browse Disney Lorcana cards by story and franchise.",
  };
}

export default async function GameFranchisesPage(
  props: {
    params: Promise<{ game: string }>;
  }
) {
  const params = await props.params;
  if (params.game !== LORCANA_ROUTE_SLUG) {
    redirect(gamePath(params.game, "/catalog"));
  }

  const data = await loadFranchises(params.game);
  if (!data.ok) {
    return (
      <section className="catalog-page">
        <div className="catalog-error">
          <div className="catalog-kicker">Franchises</div>
          <h1>{data.gameName}</h1>
          <p>{data.message}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="catalog-page">
      <div className="catalog-breadcrumb">
        <Link href={gamePath(data.game.routeSlug)}>{data.game.name}</Link>
        <span>›</span>
        <span>Franchises</span>
      </div>

      <header className="catalog-hero">
        <div>
          <div className="catalog-kicker">Browse by story</div>
          <h1>Franchises</h1>
          <p>
            Explore Lorcana by the Disney story attached to each printing—from
            Frozen and Aladdin to Mickey Mouse &amp; Friends.
          </p>
        </div>
        <div className="catalog-count">
          <span>{data.franchises.length.toLocaleString("en-US")}</span>
          stories
        </div>
      </header>

      <div className="franchise-summary">
        {data.totalCards.toLocaleString("en-US")} catalog cards grouped by story
      </div>

      <div className="franchise-grid">
        {data.franchises.map((franchise) => (
          <Link
            key={franchise.name}
            className="franchise-card"
            href={`${gamePath(data.game.routeSlug, "/catalog")}?franchise=${encodeURIComponent(franchise.name)}`}
          >
            <span>Disney story</span>
            <h2>{franchise.name}</h2>
            <strong>
              {franchise.cardCount.toLocaleString("en-US")}{" "}
              {franchise.cardCount === 1 ? "card" : "cards"}
            </strong>
          </Link>
        ))}
      </div>
    </section>
  );
}
