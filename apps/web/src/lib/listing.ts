import type { CatalogQuery, CatalogSort } from '@aureva/shared';

/** Filter state as it lives in the URL. Money is whole rupees here (paise only on the API). */
export interface ListingParams {
  q: string;
  category: string[];
  color: string[];
  size: string[];
  fabric: string[];
  inStock: boolean;
  min: string;
  max: string;
  sort: string;
  page: number;
}

export const SORT_LABELS: Record<string, string> = {
  featured: 'Featured',
  newest: 'Newest',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
  best: 'Best selling',
  relevance: 'Most relevant',
};

type Getter = (key: string) => string | undefined;
const list = (v: string | undefined) => (v ? v.split(',').filter(Boolean) : []);
const rupees = (v: string | undefined) => (v && /^\d{1,7}$/.test(v) ? v : '');

export function parseListingParams(get: Getter): ListingParams {
  const page = Number(get('page'));
  return {
    q: (get('q') ?? '').trim().slice(0, 100),
    category: list(get('category')),
    color: list(get('color')),
    size: list(get('size')),
    fabric: list(get('fabric')),
    inStock: get('availability') === 'in_stock',
    min: rupees(get('min')),
    max: rupees(get('max')),
    sort: get('sort') ?? '',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** Next.js `searchParams` object -> params. */
export function paramsFromSearchParams(sp: Record<string, string | string[] | undefined>) {
  return parseListingParams((k) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  });
}

/** Serialise only non-default values so URLs stay short and canonical. */
export function toSearchString(p: ListingParams, defaultSort: string): string {
  const u = new URLSearchParams();
  if (p.q) u.set('q', p.q);
  if (p.category.length) u.set('category', p.category.join(','));
  if (p.color.length) u.set('color', p.color.join(','));
  if (p.size.length) u.set('size', p.size.join(','));
  if (p.fabric.length) u.set('fabric', p.fabric.join(','));
  if (p.inStock) u.set('availability', 'in_stock');
  if (p.min) u.set('min', p.min);
  if (p.max) u.set('max', p.max);
  // With a search term the implicit default is relevance, so only a different choice is written.
  if (p.sort && p.sort !== (p.q ? 'relevance' : defaultSort)) u.set('sort', p.sort);
  if (p.page > 1) u.set('page', String(p.page));
  const s = u.toString();
  return s ? `?${s}` : '';
}

export interface FixedScope {
  category?: string;
  collection?: string;
  craft?: string;
  bestSellersOnly?: boolean;
  newOnly?: boolean;
  defaultSort: CatalogSort;
}

/** URL params (+ the page's fixed scope) -> API query. */
export function toApiQuery(
  p: ListingParams,
  fixed: FixedScope,
  pageSize = 12,
): Partial<CatalogQuery> {
  const category = fixed.category ? [fixed.category] : p.category;
  const q: Partial<CatalogQuery> = {
    category,
    color: p.color,
    size: p.size,
    fabric: p.fabric,
    page: p.page,
    pageSize,
    sort: (p.sort || (p.q ? 'relevance' : fixed.defaultSort)) as CatalogSort,
  };
  if (p.q) q.q = p.q;
  if (fixed.collection) q.collection = fixed.collection;
  if (fixed.craft) q.craft = fixed.craft;
  if (fixed.bestSellersOnly) q.bestSellersOnly = true;
  if (fixed.newOnly) q.newOnly = true;
  if (p.inStock) q.availability = 'in_stock';
  if (p.min) q.minPrice = Number(p.min) * 100;
  if (p.max) q.maxPrice = Number(p.max) * 100;
  return q;
}

export function toApiQueryString(q: Partial<CatalogQuery>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    u.set(k, Array.isArray(v) ? v.join(',') : v === true ? '1' : String(v));
  }
  return u.toString();
}

export const hasActiveFilters = (p: ListingParams) =>
  p.category.length + p.color.length + p.size.length + p.fabric.length > 0 ||
  p.inStock ||
  !!p.min ||
  !!p.max;
