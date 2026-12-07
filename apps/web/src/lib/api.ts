import { toApiQueryString } from './listing';
import { resilientFetch } from './resilient-fetch';
import type {
  ApiError,
  CatalogQuery,
  CatalogResponse,
  CategorySummary,
  CollectionListItem,
  CollectionSummary,
  HealthResponse,
  ListResponse,
  ProductDetail,
  ProductQuery,
  ProductSummary,
  Suggestion,
  PublicHomepage,
  RatingSummary,
  ReviewPage,
  TestimonialSummary,
} from '@aureva/shared';

const LOCAL_API_URL = 'http://127.0.0.1:4000/api/v1';
const PUBLIC_API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/**
 * Use the local API for localhost development, including Next server rendering. When a tunneled
 * storefront is opened from another device, its browser uses the explicitly configured public API.
 */
export function apiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      return process.env.NEXT_PUBLIC_LOCAL_API_URL ?? LOCAL_API_URL;
    }
    return PUBLIC_API_URL;
  }
  // Server rendering needs an absolute address: "/api/v1" only works from the browser.
  if (process.env.API_SERVER_URL) return process.env.API_SERVER_URL;
  const proxied = process.env.API_PROXY_TARGET?.replace(/\/+$/, '');
  if (proxied) return `${proxied}/api/v1`;
  if (process.env.NODE_ENV === 'development' || PUBLIC_API_URL.startsWith('/')) return LOCAL_API_URL;
  return PUBLIC_API_URL;
}

export const API_URL = apiBaseUrl();

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiError | null,
  ) {
    super(
      Array.isArray(body?.message) ? body.message.join(', ') : (body?.message ?? 'Request failed'),
    );
  }
}

interface ApiInit extends RequestInit {
  /** Seconds to cache the response in the Next.js data cache. Omit for no caching. */
  revalidate?: number;
  /** Cache tags for on-demand revalidation (default: catalog). */
  tags?: string[];
}

/** Identifies server rendering to the API. Never sent from the browser: the secret stays server side. */
const serverHeaders = (): Record<string, string> =>
  typeof window === 'undefined' && process.env.PROXY_SHARED_SECRET
    ? { 'x-proxy-secret': process.env.PROXY_SHARED_SECRET }
    : {};

export async function apiFetch<T>(
  path: string,
  { revalidate, tags = ['catalog'], ...init }: ApiInit = {},
): Promise<T> {
  const res = await resilientFetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...serverHeaders(), ...init.headers },
    ...(revalidate !== undefined
      ? { next: { revalidate, tags } }
      : { cache: 'no-store' as const }),
  });
  if (!res.ok) {
    throw new ApiRequestError(res.status, (await res.json().catch(() => null)) as ApiError | null);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Storefront data is cached briefly so the homepage is fast but stays fresh. */
const CATALOG_TTL = 60;

export const getHealth = () => apiFetch<HealthResponse>('/health');

export function getProducts(query: Partial<ProductQuery> = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
  const qs = params.size ? `?${params}` : '';
  return apiFetch<ListResponse<ProductSummary>>(`/products${qs}`, { revalidate: CATALOG_TTL });
}

/** Product detail is always fresh: price and stock edits in the admin must show up immediately. */
export const getProduct = (slug: string) =>
  apiFetch<ProductDetail>(`/products/${encodeURIComponent(slug)}`);

export const getRelatedProducts = (slug: string) =>
  apiFetch<ListResponse<ProductSummary>>(`/products/${encodeURIComponent(slug)}/related`);

export const getCategories = () =>
  apiFetch<ListResponse<CategorySummary>>('/categories', { revalidate: CATALOG_TTL });

export const getFeaturedCollection = () =>
  apiFetch<CollectionSummary>('/collections/featured', { revalidate: CATALOG_TTL });

export const getTestimonials = () =>
  apiFetch<ListResponse<TestimonialSummary>>('/testimonials', { revalidate: CATALOG_TTL });

export const subscribeToNewsletter = (email: string, source = 'homepage') =>
  apiFetch<{ subscribed: boolean }>('/newsletter/subscribe', {
    method: 'POST',
    body: JSON.stringify({ email, source }),
  });

/** Homepage sections degrade gracefully: an API failure hides the section instead of crashing. */
export async function safe<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch {
    return null;
  }
}

export const getCollection = (slug: string) =>
  apiFetch<CollectionSummary>(`/collections/${encodeURIComponent(slug)}`, {
    revalidate: CATALOG_TTL,
  });

/** Listings reflect live stock and prices, so they are never cached. */
export const getCatalog = (query: Partial<CatalogQuery>) =>
  apiFetch<CatalogResponse>(`/catalog?${toApiQueryString(query)}`);

export const getCollections = () =>
  apiFetch<ListResponse<CollectionListItem>>('/collections', { revalidate: CATALOG_TTL });

export async function getSuggestions(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const res = await fetch(`${API_URL}/catalog/suggest?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error('Suggestions unavailable');
  return ((await res.json()) as { items: Suggestion[] }).items;
}

/**
 * The published homepage (content managed in the admin). Cached for a minute and revalidated
 * on demand when the admin publishes, so changes go live without a deployment.
 */
export const getHomepage = () =>
  apiFetch<PublicHomepage>('/homepage', { revalidate: CATALOG_TTL, tags: ['homepage'] });

/** Published reviews only. Never cached: moderation must show up immediately. */
export const getReviewSummary = (productId: string) =>
  apiFetch<RatingSummary>(`/products/${encodeURIComponent(productId)}/reviews/summary`);

export const getReviews = (productId: string, query = 'sort=recent&page=1&pageSize=6') =>
  apiFetch<ReviewPage>(`/products/${encodeURIComponent(productId)}/reviews?${query}`);
