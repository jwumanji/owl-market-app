"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import { getSetImageUrl } from "./set-images";

type Variant = "table" | "headline" | "category" | "index" | "hero" | "card";

const SIZE: Record<Variant, { w: number; h: number; cls: string; placeholderCls: string }> = {
  table:    { w: 52, h: 36, cls: "sv2-thumb",        placeholderCls: "sv2-thumb-placeholder" },
  headline: { w: 64, h: 44, cls: "sets-v2-hl-thumb", placeholderCls: "sets-v2-hl-thumb-placeholder" },
  category: { w: 82, h: 62, cls: "sets-v2-category-thumb", placeholderCls: "sets-v2-category-thumb-placeholder" },
  index:    { w: 420, h: 180, cls: "sets-v2-category-art", placeholderCls: "sets-v2-category-art-placeholder" },
  hero:     { w: 150, h: 110, cls: "sets-v2-index-hero-art", placeholderCls: "sets-v2-index-hero-art-placeholder" },
  card:     { w: 320, h: 200, cls: "sets-v2-card-thumb", placeholderCls: "sets-v2-card-thumb-placeholder" },
};

/**
 * Booster-box thumbnail with an on-hover larger preview.
 *
 * The preview is rendered via position:fixed (anchored to the thumbnail's
 * getBoundingClientRect()) so it escapes the table's overflow:hidden wrap.
 * No preview is shown for sets that lack an image — the placeholder letter
 * stays as-is.
 */
export default function SetThumb({
  slug,
  code,
  color,
  imageUrl,
  fallbackImageUrl = null,
  fallbackImageKind = "card",
  variant = "table",
  priority = false,
}: {
  slug: string;
  code: string;
  color: string;
  imageUrl?: string | null;
  fallbackImageUrl?: string | null;
  fallbackImageKind?: "product" | "card";
  variant?: Variant;
  priority?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; flipLeft: boolean } | null>(null);
  const curatedImageUrl = getSetImageUrl(slug);
  const imgUrl = imageUrl ?? curatedImageUrl ?? fallbackImageUrl;
  const productImage = imageUrl != null
    ? imageUrl.includes("/promo-")
    : Boolean(curatedImageUrl) || fallbackImageKind === "product";
  const sz = SIZE[variant];

  const showPreview = useCallback(() => {
    if (["card", "category", "index", "hero"].includes(variant) || !imgUrl || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const PREVIEW_W = 232;
    const PAD = 10;
    // Prefer right side; flip to left when the right side would overflow.
    const rightEdge = r.right + PAD + PREVIEW_W;
    const flipLeft = rightEdge > window.innerWidth - 12;
    setPos({ x: flipLeft ? r.left - PAD : r.right + PAD, y: r.top + r.height / 2, flipLeft });
  }, [imgUrl, variant]);

  const hidePreview = useCallback(() => setPos(null), []);

  return (
    <>
      <span
        ref={ref}
        className={sz.cls}
        style={{ ["--thumb-color" as string]: color } as React.CSSProperties}
        onMouseEnter={showPreview}
        onMouseLeave={hidePreview}
        onFocus={showPreview}
        onBlur={hidePreview}
      >
        {imgUrl ? (
          <Image
            src={imgUrl}
            alt={productImage ? `${code} product art` : `${code} representative card`}
            className={productImage ? "is-product-image" : "is-card-image"}
            width={sz.w}
            height={sz.h}
            priority={priority}
            fetchPriority={priority ? "high" : undefined}
            loading={priority ? "eager" : undefined}
          />
        ) : (
          <span className={sz.placeholderCls} aria-hidden>
            <span>{code}</span>
            <small>Set art unavailable</small>
          </span>
        )}
      </span>
      {!(["card", "category", "index", "hero"] as Variant[]).includes(variant) && pos && imgUrl && (
        <div
          className={`sv2-thumb-preview ${pos.flipLeft ? "flip-left" : ""}`}
          style={{ left: pos.x, top: pos.y }}
          aria-hidden
        >
          <Image src={imgUrl} alt="" width={232} height={160} loading="lazy" />
          <div className="sv2-thumb-preview-caption">
            <span className="sv2-thumb-preview-code">{code}</span>
          </div>
        </div>
      )}
    </>
  );
}
