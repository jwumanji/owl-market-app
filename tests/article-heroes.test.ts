import assert from "node:assert/strict";
import test from "node:test";

import sharp from "sharp";

import {
  ARTICLE_HERO_CACHE_CONTROL,
  ARTICLE_HERO_MAX_WIDTH,
  optimizeArticleHero,
  uploadArticleHero,
} from "../src/lib/article-heroes.ts";

async function oversizedPng() {
  return sharp({
    create: {
      width: 2400,
      height: 1200,
      channels: 3,
      background: "#ff6b55",
    },
  })
    .png()
    .toBuffer();
}

test("article hero optimization creates a bounded WebP", async () => {
  const optimized = await optimizeArticleHero(await oversizedPng());
  const metadata = await sharp(optimized).metadata();

  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, ARTICLE_HERO_MAX_WIDTH);
  assert.equal(metadata.height, 800);
});

test("article hero uploads use immutable UUID paths and year-long caching", async () => {
  const source = await oversizedPng();
  let uploadedPath = "";
  let uploadedBytes: Uint8Array | null = null;
  const uploadOptions: { cacheControl?: string; contentType?: string; upsert?: boolean } = {};

  const supabase = {
    storage: {
      getBucket: async () => ({ error: null }),
      from: () => ({
        upload: async (
          path: string,
          bytes: Uint8Array,
          options: { cacheControl?: string; contentType?: string; upsert?: boolean },
        ) => {
          uploadedPath = path;
          uploadedBytes = bytes;
          Object.assign(uploadOptions, options);
          return { error: null };
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/article-heroes/${path}` },
        }),
      }),
    },
  } as unknown as Parameters<typeof uploadArticleHero>[0];
  const file = {
    type: "image/png",
    size: source.byteLength,
    arrayBuffer: async () => Uint8Array.from(source).buffer,
  } as File;

  const publicUrl = await uploadArticleHero(supabase, file, {
    gameSlug: "One Piece",
    articleSlug: "Fast Hero",
  });

  assert.match(uploadedPath, /^one-piece\/fast-hero-[0-9a-f-]+\.webp$/);
  assert.equal(uploadOptions.cacheControl, ARTICLE_HERO_CACHE_CONTROL);
  assert.equal(uploadOptions.contentType, "image/webp");
  assert.equal(uploadOptions.upsert, false);
  assert.ok(uploadedBytes);
  assert.equal((await sharp(uploadedBytes).metadata()).format, "webp");
  assert.ok(publicUrl.endsWith(uploadedPath));
});
