import type { Prisma } from '@prisma/client';
import type { AdminColour, AdminProductDetail } from '@aureva/shared';
import { parseAttributes, slugify } from '../catalog/catalog.mapper';

export const adminProductInclude = {
  variants: {
    orderBy: { createdAt: 'asc' },
    include: { inventory: true, images: { orderBy: { sortOrder: 'asc' } } },
  },
  collections: { select: { id: true } },
} satisfies Prisma.ProductInclude;

export type AdminProductRow = Prisma.ProductGetPayload<{ include: typeof adminProductInclude }>;

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const blank = (v: string | null | undefined) => !v || v.trim() === '';

export function groupColours(p: AdminProductRow): AdminColour[] {
  const groups = new Map<string, AdminProductRow['variants']>();
  for (const v of p.variants) {
    const key = v.color ?? '';
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  return [...groups.entries()].map(([name, vs]) => {
    const first = vs[0]!;
    return {
      name,
      slug: slugify(name),
      title: first.title,
      hex: first.colorHex,
      hexEnd: first.colorHexEnd,
      code: first.colorCode,
      variants: [...vs]
        .sort((a, b) => SIZE_ORDER.indexOf(a.size ?? '') - SIZE_ORDER.indexOf(b.size ?? ''))
        .map((v) => ({
          id: v.id,
          sku: v.sku,
          colorCode: v.colorCode,
          priceOverride: v.priceOverride,
          size: v.size,
          sizeNumber: v.sizeNumber,
          isActive: v.isActive,
          quantity: v.inventory?.quantity ?? null,
          reservedQuantity: v.inventory?.reservedQuantity ?? 0,
        })),
      images: vs
        .flatMap((v) => v.images)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((i) => ({
          id: i.id,
          url: i.url,
          altText: i.altText,
          sortOrder: i.sortOrder,
          isPrimary: i.isPrimary,
        })),
    };
  });
}

/**
 * What a product needs to be displayed properly: a description, at least one colour with sizes,
 * and a photograph for every colour. Publishing is refused until these exist.
 */
export function missingForPublish(p: AdminProductRow): string[] {
  const missing: string[] = [];
  if (blank(p.description)) missing.push('Description');
  const active = { ...p, variants: p.variants.filter((v) => v.isActive) };
  const colours = groupColours(active);
  if (colours.length === 0) missing.push('At least one colour with sizes');
  for (const c of colours) if (c.images.length === 0) missing.push(`Image for ${c.name}`);
  return missing;
}

/**
 * Commercial details that do NOT block publishing but are needed before the product can be
 * bought. Until they are entered the storefront shows "Price to be announced" / "Stock to be
 * confirmed" and the bag refuses the item, so nothing can be sold with a guessed value.
 */
export function recommendedBeforeSelling(p: AdminProductRow): string[] {
  const out: string[] = [];
  if (p.basePrice === null) out.push('Regular price');
  if (blank(p.fabric)) out.push('Fabric');
  for (const c of groupColours({ ...p, variants: p.variants.filter((v) => v.isActive) })) {
    for (const v of c.variants) {
      if (blank(v.sku)) out.push(`SKU for ${c.name} ${v.size}`);
      if (v.quantity === null) out.push(`Stock for ${c.name} ${v.size}`);
    }
  }
  return out;
}

export function toAdminDetail(p: AdminProductRow): AdminProductDetail {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    productCode: p.productCode,
    status: p.status,
    isFeatured: p.isFeatured,
    categoryId: p.categoryId,
    collectionIds: p.collections.map((c) => c.id),
    shortDescription: p.shortDescription,
    description: p.description,
    fabric: p.fabric,
    craft: p.craft,
    embroidery: p.embroidery,
    neckline: p.neckline,
    sleeves: p.sleeves,
    silhouette: p.silhouette,
    careInstructions: p.careInstructions,
    attributes: parseAttributes(p.attributes),
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
    regularPrice: p.basePrice,
    salePrice: p.salePrice,
    colours: groupColours(p),
    missing: missingForPublish(p),
    recommended: recommendedBeforeSelling(p),
  };
}
