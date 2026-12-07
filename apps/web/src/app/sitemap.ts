import type { MetadataRoute } from 'next';
import { getCategories, getCollections, getProducts, safe } from '@/lib/api';
import { INFO_PAGES, isPublishable } from '@/lib/info-pages';
import { SITE } from '@/lib/site';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, categories, collections] = await Promise.all([
    safe(getProducts({ limit: 48 })),
    safe(getCategories()),
    safe(getCollections()),
  ]);
  const page = (path: string, priority: number) => ({
    url: `${SITE.url}${path}`,
    changeFrequency: 'daily' as const,
    priority,
  });
  return [
    { url: SITE.url, changeFrequency: 'daily', priority: 1 },
    page('/shop', 0.9),
    page('/new-arrivals', 0.8),
    page('/best-sellers', 0.6),
    page('/collections', 0.7),
    page('/about-us', 0.5),
    page('/returns', 0.3),
    ...Object.entries(INFO_PAGES)
      .filter(([, info]) => isPublishable(info))
      .map(([slug]) => page(`/${slug}`, 0.3)),
    ...(collections?.items ?? []).map((c) => page(`/collections/${c.slug}`, 0.8)),
    ...(categories?.items ?? []).map((c) => page(`/${c.slug}`, 0.8)),
    ...(products?.items ?? []).map((p) => ({
      url: `${SITE.url}/products/${p.slug}`,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
  ];
}
