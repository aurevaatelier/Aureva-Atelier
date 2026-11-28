import type { Prisma } from '@prisma/client';
import type {
  ProductColorOption,
  ProductDetail,
  ProductSummary,
  SizeOption,
  StockStatus,
} from '@aureva/shared';
import { roundRating } from '@aureva/shared';

export const productInclude = {
  category: { select: { name: true, slug: true } },
  variants: {
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
    include: { inventory: true, images: { orderBy: { sortOrder: 'asc' } } },
  },
} satisfies Prisma.ProductInclude;

export type ProductWithRelations = Prisma.ProductGetPayload<{ include: typeof productInclude }>;
type Variant = ProductWithRelations['variants'][number];

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const NEW_WINDOW_MS = 30 * 86_400_000;

/**
 * Cloudinary delivery URL: asks Cloudinary for the best format/quality (f_auto, q_auto) so the
 * storefront's responsive image optimiser starts from a lean source. The stored URL - and the
 * uploaded original it points to - are never modified. Non-Cloudinary URLs pass through.
 */
export function deliveryUrl(url: string): string {
  const m = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?!f_auto|q_auto)(.+)$/.exec(
    url,
  );
  return m ? `${m[1]}f_auto,q_auto/${m[2]}` : url;
}

export const slugify = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Stock is only "known" when an inventory row exists. A missing row means the business has not
 * entered stock yet, which is reported as UNSET - never as zero or as a made-up quantity.
 */
function stockOf(v: Variant): Pick<SizeOption, 'stock' | 'available'> {
  const inv = v.inventory;
  if (!inv) return { stock: 'UNSET', available: null };
  const available = Math.max(inv.quantity - inv.reservedQuantity, 0);
  const stock: StockStatus =
    available === 0
      ? 'OUT_OF_STOCK'
      : available <= inv.lowStockThreshold
        ? 'LOW_STOCK'
        : 'IN_STOCK';
  return { stock, available };
}

function sizeUniverse(p: ProductWithRelations) {
  const seen = new Map<string, number | null>();
  for (const v of p.variants) if (v.size && !seen.has(v.size)) seen.set(v.size, v.sizeNumber);
  return [...seen.entries()]
    .sort(([a], [b]) => SIZE_ORDER.indexOf(a) - SIZE_ORDER.indexOf(b))
    .map(([size, sizeNumber]) => ({ size, sizeNumber }));
}

function toColors(p: ProductWithRelations): ProductColorOption[] {
  const universe = sizeUniverse(p);
  const byColor = new Map<string, Variant[]>();
  for (const v of p.variants) {
    if (!v.color) continue;
    byColor.set(v.color, [...(byColor.get(v.color) ?? []), v]);
  }

  const colors: ProductColorOption[] = [];
  for (const [name, variants] of byColor) {
    const first = variants[0]!;
    const seenUrls = new Set<string>();
    const images = variants
      .flatMap((v) => v.images)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .filter((img) => !seenUrls.has(img.url) && seenUrls.add(img.url))
      .map((img) => ({ url: deliveryUrl(img.url), alt: img.altText ?? p.name }));
    if (images.length === 0) continue;

    const sizes: SizeOption[] = universe.map(({ size, sizeNumber }) => {
      const v = variants.find((x) => x.size === size);
      if (!v) {
        return {
          size,
          sizeNumber,
          offered: false,
          variantId: null,
          sku: null,
          stock: 'UNSET',
          available: null,
        };
      }
      return {
        size,
        sizeNumber,
        offered: true,
        variantId: v.id,
        sku: v.sku,
        ...stockOf(v),
      };
    });
    const nums = sizes.filter((s) => s.offered && s.sizeNumber !== null).map((s) => s.sizeNumber!);

    colors.push({
      slug: slugify(name),
      name,
      title: first.title ?? name,
      hex: first.colorHex ?? '#C9A96E',
      hexEnd: first.colorHexEnd,
      imageUrl: images[0]!.url,
      hoverImageUrl: images[1]?.url ?? null,
      images,
      sizes,
      sizeRange: nums.length ? `${Math.min(...nums)}–${Math.max(...nums)}` : null,
    });
  }
  return colors;
}

export function toProductSummary(p: ProductWithRelations): ProductSummary {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    craft: p.craft,
    shortDescription: p.shortDescription,
    regularPrice: p.basePrice,
    salePrice: p.salePrice,
    isNew: Date.now() - p.createdAt.getTime() < NEW_WINDOW_MS,
    category: p.category,
    colors: toColors(p),
    // Maintained from published reviews only; no reviews means no rating (never a placeholder).
    rating:
      p.ratingCount > 0
        ? { average: roundRating(p.ratingSum, p.ratingCount)!, count: p.ratingCount }
        : null,
  };
}

export function toProductDetail(
  p: ProductWithRelations,
  collections: { name: string; slug: string }[] = [],
): ProductDetail {
  return {
    ...toProductSummary(p),
    description: p.description,
    fabric: p.fabric,
    embroidery: p.embroidery,
    neckline: p.neckline,
    sleeves: p.sleeves,
    silhouette: p.silhouette,
    careInstructions: p.careInstructions,
    sizeChart: sizeUniverse(p),
    collections,
    attributes: parseAttributes(p.attributes),
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
  };
}

/** `attributes` is free-form JSON in the database: accept only well-formed label/value pairs. */
export function parseAttributes(raw: unknown): { label: string; value: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const o = r as { label?: unknown; value?: unknown };
    return typeof o?.label === 'string' && typeof o?.value === 'string'
      ? [{ label: o.label, value: o.value }]
      : [];
  });
}
