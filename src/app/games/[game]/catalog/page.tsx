import { publicGameStaticParams } from "@/lib/static-game-params";
import CatalogPageShell from "./CatalogPageShell";
import "./catalog.css";

export const revalidate = 3600;
export const preferredRegion = "bom1";

export function generateStaticParams() {
  return publicGameStaticParams();
}

export async function generateMetadata(props: { params: Promise<{ game: string }> }) {
  const params = await props.params;
  return {
    title: `${params.game.replace(/-/g, " ")} cards - Moon Market`,
  };
}

export default async function GameCatalogPage(props: { params: Promise<{ game: string }> }) {
  const params = await props.params;
  return <CatalogPageShell gameRouteSlug={params.game} />;
}
