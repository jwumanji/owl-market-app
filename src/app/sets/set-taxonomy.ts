import type { SetData } from "./sets-data";

export type SetType = NonNullable<SetData["type"]>;
export type SetCategoryKey =
  | "booster"
  | "extra_premium"
  | "starter"
  | "promo_cards"
  | "promo_products"
  | "organized";

export const SET_TYPE_LABELS: Record<SetType, string> = {
  op: "Booster",
  eb: "Extra Booster",
  prb: "Premium Booster",
  st: "Starter Deck",
  promo: "Promo Cards",
  anniversary: "Anniversary",
  collection: "Card Collection",
  special: "Special Set",
  main: "Main Set",
  organized: "Organized Play",
  judge: "Judge Promo",
};

export const SET_CATEGORY_ORDER: SetCategoryKey[] = [
  "booster",
  "extra_premium",
  "starter",
  "promo_cards",
  "promo_products",
  "organized",
];

export const SET_CATEGORY_LABELS: Record<SetCategoryKey, string> = {
  booster: "Booster Sets",
  extra_premium: "Extra & Premium",
  starter: "Starter Decks",
  promo_cards: "Promo Cards",
  promo_products: "Promo Products",
  organized: "Organized Play",
};

export const SET_CATEGORY_SHORT_CODES: Record<SetCategoryKey, string> = {
  booster: "BOOST",
  extra_premium: "EXTRA",
  starter: "DECK",
  promo_cards: "CARDS",
  promo_products: "PRODUCTS",
  organized: "PLAY",
};

export function classifySetType(code: string): SetType {
  const normalized = code.trim().toUpperCase();
  if (["OGN", "SFD", "UNL"].includes(normalized)) return "main";
  if (normalized === "OGS") return "st";
  if (normalized === "OPP") return "organized";
  if (normalized === "JDG") return "judge";
  if (normalized === "P" || normalized === "N") return "promo";
  if (normalized.startsWith("PRB")) return "prb";
  if (normalized.startsWith("OP")) return "op";
  if (normalized.startsWith("EB")) return "eb";
  if (normalized.startsWith("ST")) return "st";
  return "promo";
}

export function categoryForSetType(type: SetType): SetCategoryKey {
  if (type === "op" || type === "main") return "booster";
  if (type === "eb" || type === "prb") return "extra_premium";
  if (type === "st") return "starter";
  if (type === "promo") return "promo_cards";
  if (type === "anniversary" || type === "collection" || type === "special") {
    return "promo_products";
  }
  return "organized";
}

export function categoryForSet(set: Pick<SetData, "type" | "code">): SetCategoryKey {
  return categoryForSetType(set.type ?? classifySetType(set.code));
}

export function categoryLabel(category: SetCategoryKey, sets: Array<Pick<SetData, "type" | "code">>) {
  if (category !== "booster") return SET_CATEGORY_LABELS[category];
  const types = new Set(sets.map((set) => set.type ?? classifySetType(set.code)));
  return types.has("main") && !types.has("op") ? "Main Sets" : SET_CATEGORY_LABELS.booster;
}
