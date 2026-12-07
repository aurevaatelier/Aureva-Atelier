import type { Metadata } from 'next';
import { HomepageView } from '@/components/home/homepage-view';
import { ReviewReminderGate } from '@/components/reviews/review-reminder-gate';
import {
  getCategories,
  getCollection,
  getFeaturedCollection,
  getHomepage,
  getProducts,
  getTestimonials,
  safe,
} from '@/lib/api';
import { fallbackHomepage } from '@/lib/homepage';
import { SITE } from '@/lib/site';

export const metadata: Metadata = {
  title: { absolute: 'Aureva Atelier | Handcrafted Chikankari & Indian Ethnic Wear' },
  description: SITE.description,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: SITE.name,
    title: 'Aureva Atelier | Elegance Woven in Every Detail',
    description: SITE.description,
    images: [{ url: '/products/hero-main.jpg', width: 1000, height: 1333, alt: SITE.name }],
  },
  twitter: { card: 'summary_large_image' },
};

// Re-render at most once a minute; publishing in the admin also revalidates immediately.
export const revalidate = 60;

export default async function HomePage() {
  // Independent requests run in parallel; each section hides itself if its data is unavailable.
  const [home, products, categories, testimonials] = await Promise.all([
    safe(getHomepage()),
    safe(getProducts({ sort: 'newest', limit: 8 })),
    safe(getCategories()),
    safe(getTestimonials()),
  ]);
  // While re-rendering on the live site, an unreachable API must not replace the cached homepage
  // with an empty one: failing here makes Next.js keep serving the last good copy. The build itself
  // may run while the API is asleep, so it still renders the fallback.
  if (
    (!home || !products || !categories) &&
    process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build'
  ) {
    throw new Error('Homepage data is unavailable');
  }
  const page = home ?? fallbackHomepage();
  const { featuredSlug, spotlightSlug } = page.collections;
  const [featured, spotlight] = await Promise.all([
    safe(featuredSlug ? getCollection(featuredSlug) : getFeaturedCollection()),
    spotlightSlug ? safe(getCollection(spotlightSlug)) : null,
  ]);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE.name,
    url: SITE.url,
    logo: `${SITE.url}/brand/aureva-logo.png`,
    description: SITE.description,
    sameAs: SITE.social.map((s) => s.href),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <HomepageView
        home={page}
        data={{
          products: products?.items ?? [],
          categories: categories?.items ?? [],
          featured,
          spotlight,
          testimonials: testimonials?.items ?? [],
        }}
      />
      {/* Signed-in customers only, after the page is idle; renders nothing otherwise. */}
      <ReviewReminderGate />
    </>
  );
}
