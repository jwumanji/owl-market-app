import { gamePath } from "@/lib/game-routes";
import {
  loadPublicCatalogInitialPage,
  type PublicCatalogFilters,
} from "@/lib/public-catalog";
import CatalogExplorer from "./CatalogExplorer";

export default async function CatalogPageShell({
  gameRouteSlug,
  initialFilters = {},
  lockedFilters = {},
  basePath = gamePath(gameRouteSlug, "/catalog"),
}: {
  gameRouteSlug: string;
  initialFilters?: PublicCatalogFilters;
  lockedFilters?: PublicCatalogFilters;
  basePath?: string;
}) {
  const effectiveFilters = { ...initialFilters, ...lockedFilters };
  const result = await loadPublicCatalogInitialPage(gameRouteSlug, effectiveFilters);

  if (!result.ok) {
    return (
      <section className="catalog-page">
        <div className="catalog-error">
          <div className="catalog-kicker">Card catalog</div>
          <h1>{gameRouteSlug.replace(/-/g, " ")}</h1>
          <p>{result.error.message}</p>
        </div>
      </section>
    );
  }

  return (
    <CatalogExplorer
      initialData={result}
      initialFilters={effectiveFilters}
      lockedFilters={lockedFilters}
      basePath={basePath}
    />
  );
}
