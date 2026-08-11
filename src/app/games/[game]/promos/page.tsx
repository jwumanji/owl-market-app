import { publicGameStaticParams } from "@/lib/static-game-params";
import GameCatalogPage from "../catalog/page";

export const revalidate = 3600;

export function generateStaticParams() {
  return publicGameStaticParams();
}

export default async function GamePromosPage(
  props: {
    params: Promise<{ game: string }>;
  }
) {
  const params = await props.params;
  return GameCatalogPage({
    params: Promise.resolve(params),
    searchParams: Promise.resolve({ variant: "PROMO" }),
  });
}
