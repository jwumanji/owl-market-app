import { Buffer } from "node:buffer";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";

export const ARTICLE_HERO_BUCKET = "article-heroes";
export const MAX_ARTICLE_HERO_SIZE_BYTES = 8 * 1024 * 1024;
export const ARTICLE_HERO_MAX_WIDTH = 1600;
export const ARTICLE_HERO_CACHE_CONTROL = "31536000";

const HERO_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

function safePathSegment(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

export function isArticleHeroFile(value: FormDataEntryValue | null): value is File {
  return typeof File !== "undefined" && value instanceof File && value.size > 0;
}

export async function optimizeArticleHero(input: Buffer) {
  return sharp(input, { animated: false })
    .rotate()
    .resize({
      width: ARTICLE_HERO_MAX_WIDTH,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer();
}

export async function ensureArticleHeroBucket(supabase: SupabaseClient) {
  const { error } = await supabase.storage.getBucket(ARTICLE_HERO_BUCKET);
  if (!error) return;

  const { error: createError } = await supabase.storage.createBucket(ARTICLE_HERO_BUCKET, {
    public: true,
    fileSizeLimit: MAX_ARTICLE_HERO_SIZE_BYTES,
    allowedMimeTypes: Array.from(HERO_CONTENT_TYPES),
  });

  if (createError && !/already exists/i.test(createError.message)) {
    throw new Error(createError.message);
  }
}

export async function uploadArticleHero(
  supabase: SupabaseClient,
  file: File,
  { gameSlug, articleSlug }: { gameSlug: string; articleSlug: string },
) {
  if (!HERO_CONTENT_TYPES.has(file.type)) {
    throw new Error("Hero images must be JPEG, PNG, WEBP, or AVIF files.");
  }

  if (file.size > MAX_ARTICLE_HERO_SIZE_BYTES) {
    throw new Error("Hero images must be 8 MB or smaller.");
  }

  await ensureArticleHeroBucket(supabase);
  const optimized = await optimizeArticleHero(Buffer.from(await file.arrayBuffer()));
  const path = `${safePathSegment(gameSlug)}/${safePathSegment(articleSlug)}-${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from(ARTICLE_HERO_BUCKET)
    .upload(path, optimized, {
      cacheControl: ARTICLE_HERO_CACHE_CONTROL,
      contentType: "image/webp",
      upsert: false,
    });

  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from(ARTICLE_HERO_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

export async function removeArticleHero(supabase: SupabaseClient, publicUrl: string | null) {
  if (!publicUrl) return;

  const marker = `/storage/v1/object/public/${ARTICLE_HERO_BUCKET}/`;
  const markerIndex = publicUrl.indexOf(marker);
  if (markerIndex < 0) return;

  const path = decodeURIComponent(publicUrl.slice(markerIndex + marker.length));
  if (!path || path.includes("..")) return;
  await supabase.storage.from(ARTICLE_HERO_BUCKET).remove([path]);
}
