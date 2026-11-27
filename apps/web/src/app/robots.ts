import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/site';

/**
 * Until launch (SITE_INDEXING is not "allow") every crawler is turned away. At launch the normal
 * rules apply: private and utility pages stay out of the index.
 */
export default function robots(): MetadataRoute.Robots {
  if (!SITE.indexingAllowed) {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/design-system', '/status', '/search', '/checkout'],
      },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
