import type { ImageLoader } from 'next/image';
import type { CSSProperties } from 'react';
import {
  FREE_SHIPPING_TOKEN,
  HERO_LAYOUT_SLOTS,
  defaultHomepageContent,
  type ProductSummary,
  type PublicHomepage,
  type ResolvedSlot,
} from '@aureva/shared';
import { productHref } from './catalog';

export const isCloudinary = (src: string) => src.startsWith('https://res.cloudinary.com/');

/**
 * Responsive delivery straight from Cloudinary: the original is never altered, each request asks
 * for a width-limited copy (no upscaling, no cropping, no distortion) in the best format the
 * browser supports (f_auto: AVIF / WebP / JPEG) at automatic quality.
 */
export const cloudinaryLoader: ImageLoader = ({ src, width, quality }) =>
  src.replace(
    '/upload/',
    `/upload/c_limit,f_auto,${quality ? `q_${quality}` : 'q_auto'},w_${width}/`,
  );

/** Library media goes through Cloudinary; local/catalogue photos keep Next's own optimiser. */
export const loaderFor = (src: string) => (isCloudinary(src) ? cloudinaryLoader : undefined);

export function mediaStyle(slot: Pick<ResolvedSlot, 'focalX' | 'focalY' | 'fit'>): CSSProperties {
  return { objectFit: slot.fit, objectPosition: `${slot.focalX}% ${slot.focalY}%` };
}

/** A catalogue photograph chosen for a hero slot. */
export interface CatalogPick {
  src: string;
  alt: string;
  href: string;
}

/**
 * Hero slots that reuse product photography: the chosen product's first colourway, else the newest
 * products not already shown. Nothing is copied or invented; unpublished products are skipped
 * because they are not in the storefront list.
 */
export function pickCatalogPhotos(
  slots: ResolvedSlot[],
  products: ProductSummary[],
): (CatalogPick | null)[] {
  const used = new Set<string>();
  const photoOf = (p: ProductSummary): CatalogPick | null => {
    const color = p.colors[0];
    if (!color || used.has(color.imageUrl)) return null;
    return {
      src: color.imageUrl,
      alt: color.images[0]?.alt ?? color.title,
      href: productHref(p.slug, color.slug),
    };
  };
  // Preferred products first, so a fallback never takes a photo a later slot asked for.
  const chosen = slots.map((s) => {
    if (s.kind !== 'image' || s.desktop || !('catalogProductSlug' in s)) return null;
    const p = s.catalogProductSlug ? products.find((x) => x.slug === s.catalogProductSlug) : null;
    const pick = p ? photoOf(p) : null;
    if (pick) used.add(pick.src);
    return pick;
  });
  return slots.map((s, i) => {
    if (chosen[i]) return chosen[i];
    if (s.desktop || s.catalogProductSlug === undefined) return null;
    for (const p of products) {
      const pick = photoOf(p);
      if (pick) {
        used.add(pick.src);
        return pick;
      }
    }
    return null;
  });
}

/**
 * Used only if the API cannot be reached: the original design, with any line that depends on live
 * checkout settings (the free-shipping amount) left out rather than guessed.
 */
export function fallbackHomepage(): PublicHomepage {
  const c = defaultHomepageContent(null);
  const { slots, highlights, ...hero } = c.hero;
  return {
    version: null,
    publishedAt: null,
    hero: {
      ...hero,
      slots: slots.slice(0, HERO_LAYOUT_SLOTS[c.hero.layout].length).map((s) => ({
        kind: 'image',
        catalogProductSlug: s.productSlug,
        desktop: null,
        mobile: null,
        alt: s.alt,
        focalX: s.focalX,
        focalY: s.focalY,
        fit: s.fit,
        href: s.href,
        autoplay: s.autoplay,
        loop: s.loop,
      })),
      highlights: highlights.map((h) => h.text).filter((t) => !t.includes(FREE_SHIPPING_TOKEN)),
    },
    announcements: [],
    sections: c.sections
      .filter((s) => s.enabled)
      .map((s) => ({ id: s.id, type: s.type })) as PublicHomepage['sections'],
    collections: c.collections,
  };
}
