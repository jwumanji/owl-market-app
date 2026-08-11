export const CARD_HERO_CSS_WIDTH = 230;
export const CARD_HERO_QUALITY = 60;

// These are the configured Next.js image rungs commonly selected for a
// 230 CSS-pixel hero from 1x through 3x device-pixel ratios.
export const CARD_HERO_WARM_WIDTHS = [256, 384, 576, 640, 750] as const;

const CARD_HERO_WARM_WIDTH_SET = new Set<number>(CARD_HERO_WARM_WIDTHS);
const LEGACY_CARD_HERO_WIDTH_ALIASES = new Map<number, number>([
  // Existing cron URLs still name the old 300px hero rungs. Normalize them
  // until the schedules can be simplified without warming unused transforms.
  [828, 640],
  [1080, 750],
]);

export function normalizeCardHeroWarmWidth(width: number): number | null {
  const normalized = LEGACY_CARD_HERO_WIDTH_ALIASES.get(width) ?? width;
  return CARD_HERO_WARM_WIDTH_SET.has(normalized) ? normalized : null;
}
