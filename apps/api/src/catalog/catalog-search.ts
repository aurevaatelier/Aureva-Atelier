import type { Prisma } from '@prisma/client';
import type {
  CatalogFacets,
  CatalogQuery,
  CatalogResponse,
  CatalogSort,
  FacetOption,
  ProductColorOption,
  ProductSummary,
  Suggestion,
} from '@aureva/shared';
import { productInclude, slugify, toProductSummary } from './catalog.mapper';

export const catalogInclude = {
  ...productInclude,
  collections: { select: { slug: true, name: true, isActive: true } },
} satisfies Prisma.ProductInclude;

export type CatalogProduct = Prisma.ProductGetPayload<{ include: typeof catalogInclude }>;

/** One colourway of one product - the unit that is filtered, sorted, searched and paginated. */
interface Entry {
  product: CatalogProduct;
  summary: ProductSummary;
  color: ProductColorOption;
  colorOrder: number;
  price: number | null;
  fabricSlug: string | null;
  sales: number;
  inStock: boolean;
  /** [normalised text, weight] pairs used for search matching and ranking */
  fields: [string, number][];
}

/** Lower-case and strip accents so "ombre" finds "Ombré". */
export const normalise = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const tokens = (q: string) =>
  normalise(q)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export const effectivePrice = (regular: number | null, sale: number | null): number | null =>
  regular === null ? null : sale !== null && sale < regular ? sale : regular;

export function buildEntries(products: CatalogProduct[], sales: Map<string, number>): Entry[] {
  const entries: Entry[] = [];
  for (const product of products) {
    const summary = toProductSummary(product);
    const price = effectivePrice(summary.regularPrice, summary.salePrice);
    summary.colors.forEach((color, colorOrder) => {
      const text = (v: string | null | undefined, w: number): [string, number] => [
        normalise(v ?? ''),
        w,
      ];
      entries.push({
        product,
        summary,
        color,
        colorOrder,
        price,
        fabricSlug: product.fabric ? slugify(product.fabric) : null,
        sales: sales.get(`${product.id}:${color.slug}`) ?? 0,
        inStock: color.sizes.some((s) => s.stock === 'IN_STOCK' || s.stock === 'LOW_STOCK'),
        fields: [
          text(product.name, 4),
          text(color.title, 4),
          text(color.name, 4),
          text(product.category.name, 2),
          text(product.craft, 2),
          text(product.fabric, 2),
          text(product.embroidery, 2),
          ...product.collections.map((c) => text(c.name, 2)),
          text(product.shortDescription, 1),
          text(product.description, 1),
        ],
      });
    });
  }
  return entries;
}

/** Every token must appear in some field. Returns the relevance score, or 0 for no match. */
function relevance(e: Entry, toks: string[]): number {
  let score = 0;
  for (const t of toks) {
    let best = 0;
    for (const [text, weight] of e.fields) if (text.includes(t)) best = Math.max(best, weight);
    if (best === 0) return 0;
    score += best;
  }
  return score;
}

type Facet = 'category' | 'color' | 'size' | 'fabric' | 'availability' | 'price';

function matches(e: Entry, q: CatalogQuery, toks: string[], skip?: Facet): boolean {
  if (toks.length && relevance(e, toks) === 0) return false;
  if (q.collection && !e.product.collections.some((c) => c.slug === q.collection)) return false;
  if (q.craft && e.product.craft?.toLowerCase() !== q.craft.toLowerCase()) return false;
  if (q.bestSellersOnly && e.sales === 0) return false;
  if (q.newOnly && !e.summary.isNew) return false;
  if (skip !== 'category' && q.category.length && !q.category.includes(e.product.category.slug)) {
    return false;
  }
  if (skip !== 'color' && q.color.length && !q.color.includes(e.color.slug)) return false;
  if (
    skip !== 'size' &&
    q.size.length &&
    !e.color.sizes.some((s) => s.offered && s.stock !== 'OUT_OF_STOCK' && q.size.includes(s.size))
  ) {
    return false;
  }
  if (skip !== 'fabric' && q.fabric.length && !(e.fabricSlug && q.fabric.includes(e.fabricSlug))) {
    return false;
  }
  if (skip !== 'availability' && q.availability === 'in_stock' && !e.inStock) return false;
  if (skip !== 'price' && (q.minPrice !== undefined || q.maxPrice !== undefined)) {
    // An unpriced colourway can't satisfy a price range - never guess.
    if (e.price === null) return false;
    if (q.minPrice !== undefined && e.price < q.minPrice) return false;
    if (q.maxPrice !== undefined && e.price > q.maxPrice) return false;
  }
  return true;
}

function countBy(
  entries: Entry[],
  key: (e: Entry) => string[],
  label: (value: string, e: Entry) => Pick<FacetOption, 'label' | 'hex' | 'hexEnd'>,
): FacetOption[] {
  const map = new Map<string, FacetOption>();
  for (const e of entries) {
    for (const value of key(e)) {
      const cur = map.get(value);
      if (cur) cur.count++;
      else map.set(value, { value, count: 1, ...label(value, e) });
    }
  }
  return [...map.values()];
}

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

export function buildFacets(entries: Entry[], q: CatalogQuery, toks: string[]): CatalogFacets {
  // Disjunctive facets: each facet's counts ignore its own filter so users can widen a selection.
  const without = (f: Facet) => entries.filter((e) => matches(e, q, toks, f));
  const prices = without('price')
    .map((e) => e.price)
    .filter((p): p is number => p !== null);
  return {
    categories: countBy(
      without('category'),
      (e) => [e.product.category.slug],
      (_, e) => ({
        label: e.product.category.name,
      }),
    ).sort((a, b) => a.label.localeCompare(b.label)),
    colors: countBy(
      without('color'),
      (e) => [e.color.slug],
      (_, e) => ({
        label: e.color.name,
        hex: e.color.hex,
        hexEnd: e.color.hexEnd,
      }),
    ).sort((a, b) => a.label.localeCompare(b.label)),
    sizes: countBy(
      without('size'),
      (e) =>
        e.color.sizes.filter((s) => s.offered && s.stock !== 'OUT_OF_STOCK').map((s) => s.size),
      (v) => ({ label: v }),
    ).sort((a, b) => SIZE_ORDER.indexOf(a.value) - SIZE_ORDER.indexOf(b.value)),
    fabrics: countBy(
      without('fabric'),
      (e) => (e.fabricSlug ? [e.fabricSlug] : []),
      (_, e) => ({ label: e.product.fabric ?? '' }),
    ).sort((a, b) => a.label.localeCompare(b.label)),
    inStockCount: without('availability').filter((e) => e.inStock).length,
    price: prices.length
      ? { min: Math.min(...prices), max: Math.max(...prices) }
      : { min: null, max: null },
  };
}

function compare(sort: CatalogSort, a: Entry, b: Entry, score: Map<Entry, number>): number {
  const newest = b.product.createdAt.getTime() - a.product.createdAt.getTime();
  const featured = Number(b.product.isFeatured) - Number(a.product.isFeatured);
  // nulls (no price yet) always sort last
  const byPrice = (dir: 1 | -1) =>
    a.price === null
      ? b.price === null
        ? 0
        : 1
      : b.price === null
        ? -1
        : (a.price - b.price) * dir;
  let primary = 0;
  switch (sort) {
    case 'newest':
      primary = newest;
      break;
    case 'price_asc':
      primary = byPrice(1);
      break;
    case 'price_desc':
      primary = byPrice(-1);
      break;
    case 'best':
      primary = b.sales - a.sales;
      break;
    case 'relevance':
      primary = (score.get(b) ?? 0) - (score.get(a) ?? 0) || featured;
      break;
    default:
      primary = featured;
  }
  return primary || newest || a.colorOrder - b.colorOrder;
}

export function runCatalog(
  products: CatalogProduct[],
  sales: Map<string, number>,
  q: CatalogQuery,
): CatalogResponse {
  const toks = q.q ? tokens(q.q) : [];
  const entries = buildEntries(products, sales);
  const sort: CatalogSort = q.sort ?? (toks.length ? 'relevance' : 'featured');

  const matched = entries.filter((e) => matches(e, q, toks));
  const score = new Map(matched.map((e) => [e, relevance(e, toks)]));
  matched.sort((a, b) => compare(sort, a, b, score));

  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, totalPages);
  const slice = matched.slice((page - 1) * q.pageSize, page * q.pageSize);

  return {
    items: slice.map((e) => ({ product: e.summary, colorSlug: e.color.slug })),
    total,
    page,
    pageSize: q.pageSize,
    totalPages,
    sort,
    facets: buildFacets(entries, q, toks),
  };
}

export function runSuggest(
  products: CatalogProduct[],
  collections: { name: string; slug: string }[],
  categories: { name: string; slug: string }[],
  raw: string,
  limit = 6,
): Suggestion[] {
  const toks = tokens(raw);
  if (!toks.length) return [];
  const entries = buildEntries(products, new Map());
  const out: Suggestion[] = entries
    .map((e) => ({ e, s: relevance(e, toks) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map(({ e }) => ({
      type: 'product' as const,
      label: e.color.title,
      sublabel: e.color.name,
      href: `/products/${e.product.slug}?color=${e.color.slug}`,
      imageUrl: e.color.imageUrl,
    }));
  const named = (
    list: { name: string; slug: string }[],
    type: 'category' | 'collection',
    base: string,
  ) =>
    list
      .filter((x) => toks.every((t) => normalise(x.name).includes(t)))
      .map((x) => ({ type, label: x.name, href: `${base}${x.slug}` }));
  return [
    ...named(collections, 'collection', '/collections/'),
    ...named(categories, 'category', '/'),
    ...out,
  ].slice(0, limit);
}
