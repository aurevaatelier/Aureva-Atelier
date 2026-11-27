import type { Metadata } from 'next';
import { AvaCollection } from '@/components/home/ava-collection';
import { BrandStory } from '@/components/home/brand-story';
import { Craftsmanship } from '@/components/home/craftsmanship';
import { FeaturedCollection } from '@/components/home/featured-collection';
import { Hero } from '@/components/home/hero';
import type { HeroPick } from '@/components/home/hero';
import { Newsletter } from '@/components/home/newsletter';
import { NewArrivals } from '@/components/home/new-arrivals';
import { ShopByCategory } from '@/components/home/shop-by-category';
import { Testimonials } from '@/components/home/testimonials';
import {
  getCategories,
  getCollection,
  getFeaturedCollection,
  getProducts,
  getTestimonials,
  safe,
} from '@/lib/api';
import { productHref } from '@/lib/catalog';
import { HERO_PRODUCT_SLUGS, HOME_SUMMER_COLLECTION, SITE } from '@/lib/site';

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

// Re-render at most once a minute; data fetches are also cached for 60s.
export const revalidate = 60;

export default async function HomePage() {
  // Independent requests run in parallel; each section hides itself if its data is unavailable.
  const [products, categories, collection, summer, testimonials] = await Promise.all([
    safe(getProducts({ sort: 'newest', limit: 8 })),
    safe(getCategories()),
    safe(getFeaturedCollection()),
    safe(getCollection(HOME_SUMMER_COLLECTION)),
    safe(getTestimonials()),
  ]);

  // Hero photography comes from real catalogue data: preferred products first, then the newest.
  const items = products?.items ?? [];
  const ordered = [
    ...HERO_PRODUCT_SLUGS.map((slug) => items.find((p) => p.slug === slug)).filter(
      (p): p is NonNullable<typeof p> => !!p,
    ),
    ...items,
  ];
  const heroPicks: HeroPick[] = [];
  for (const p of ordered) {
    const color = p.colors[0];
    if (!color || heroPicks.some((h) => h.src === color.imageUrl)) continue;
    heroPicks.push({
      src: color.imageUrl,
      alt: color.images[0]?.alt ?? color.title,
      href: productHref(p.slug, color.slug),
    });
    if (heroPicks.length === 2) break;
  }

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
      <Hero
        picks={heroPicks}
        collectionHref={collection ? `/collections/${collection.slug}` : '/collections'}
      />
      <ShopByCategory categories={categories?.items ?? []} />
      <NewArrivals products={products?.items ?? []} />
      {collection && <FeaturedCollection collection={collection} />}
      {summer && <AvaCollection collection={summer} />}
      <BrandStory />
      <Craftsmanship />
      <Testimonials items={testimonials?.items ?? []} />
      <Newsletter />
    </>
  );
}
