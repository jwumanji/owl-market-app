import { gamePath } from "@/lib/game-routes";
import { publicGameStaticParams } from "@/lib/static-game-params";
import CatalogPageShell from "../catalog/CatalogPageShell";
import "../catalog/catalog.css";

export const revalidate = 3600;
export const preferredRegion = "bom1";

export function generateStaticParams() {
  return publicGameStaticParams();
}

export default async function GamePromosPage(props: { params: Promise<{ game: string }> }) {
  const params = await props.params;
  return (
    <CatalogPageShell
      gameRouteSlug={params.game}
      initialFilters={{ variant: "PROMO" }}
      lockedFilters={{ variant: "PROMO" }}
      basePath={gamePath(params.game, "/promos")}
    />
  );
}
