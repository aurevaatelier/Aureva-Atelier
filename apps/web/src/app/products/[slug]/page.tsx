import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SectionHeading } from '@/components/home/section-heading';
import { ProductCard } from '@/components/product/product-card';
import { ProductView } from '@/components/product/product-view';
import { ProductReviews } from '@/components/reviews/product-reviews';
import {
  ApiRequestError,
  getProduct,
  getRelatedProducts,
  getReviewSummary,
  getReviews,
  safe,
} from '@/lib/api';
import { colorways, effectivePrice, isPurchasableStock } from '@/lib/catalog';
import { SITE } from '@/lib/site';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ color?: string; size?: string }>;
}

async function load(slug: string) {
  try {
    return await getProduct(slug);
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) notFound();
    throw err;
  }
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  const p = await load(params.slug);
  const color = p.colors.find((c) => c.slug === searchParams.color) ?? p.colors[0];
  const title = p.seoTitle ?? (color ? `${p.name} — ${color.title}` : p.name);
  const description =
    p.seoDescription ??
    p.shortDescription ??
    (p.description ? p.description.slice(0, 160) : undefined);
  return {
    title,
    description,
    // One canonical URL per product, whichever colour is selected.
    alternates: { canonical: `/products/${p.slug}` },
    openGraph: {
      type: 'website',
      title,
      description,
      images: color ? [{ url: color.imageUrl, alt: color.images[0]?.alt ?? title }] : [],
    },
  };
}

export default async function ProductPage(props: Props) {
  const [params, searchParams] = await Promise.all([props.params, props.searchParams]);
  const product = await load(params.slug);
  const [related, reviewSummary, reviewPage] = await Promise.all([
    safe(getRelatedProducts(params.slug)),
    safe(getReviewSummary(product.id)),
    safe(getReviews(product.id)),
  ]);

  // Structured data only states what is known: no offer unless a real price is set.
  const price = effectivePrice(product);
  const inStock = product.colors.some((c) =>
    c.sizes.some((s) => s.offered && isPurchasableStock(s.stock)),
  );
  const complete = price !== null && product.colors.some((c) => c.images.length > 0);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    brand: { '@type': 'Brand', name: SITE.name },
    image: product.colors.flatMap((c) => c.images.map((i) => i.url)),
    // Ratings and reviews only when real published reviews exist AND are shown on this page.
    ...(reviewSummary &&
    reviewSummary.count > 0 &&
    reviewSummary.average !== null &&
    reviewPage?.items.length
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: reviewSummary.average.toFixed(1),
            reviewCount: reviewSummary.count,
            bestRating: 5,
            worstRating: 1,
          },
          review: reviewPage.items.map((r) => ({
            '@type': 'Review',
            author: { '@type': 'Person', name: r.author },
            datePublished: r.publishedAt.slice(0, 10),
            reviewRating: {
              '@type': 'Rating',
              ratingValue: r.rating,
              bestRating: 5,
              worstRating: 1,
            },
            ...(r.title && { name: r.title }),
            reviewBody: r.body,
          })),
        }
      : {}),
    ...(price !== null && {
      offers: {
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: (price / 100).toFixed(2),
        availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      },
    }),
  };

  return (
    <>
      {complete && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
        />
      )}
      <ProductView
        product={product}
        initialColorSlug={searchParams.color}
        initialSize={searchParams.size}
      />

      {reviewSummary && reviewPage && (
        <div className="container-luxe pb-4">
          <ProductReviews
            productId={product.id}
            productName={product.name}
            fallbackImage={product.colors[0]?.imageUrl ?? null}
            initialSummary={reviewSummary}
            initialPage={reviewPage}
          />
        </div>
      )}

      {related && related.items.length > 0 && (
        <section aria-labelledby="related-title" className="container-luxe py-16 lg:py-24">
          <SectionHeading
            eyebrow="You may also love"
            title={<span id="related-title">Related pieces</span>}
          />
          <ul className="mt-12 grid grid-cols-2 gap-x-4 gap-y-12 lg:grid-cols-4 lg:gap-x-8">
            {colorways(related.items)
              .slice(0, 4)
              .map(({ product: p, color }) => (
                <li key={`${p.id}-${color.slug}`}>
                  <ProductCard product={p} colorSlug={color.slug} />
                </li>
              ))}
          </ul>
        </section>
      )}
    </>
  );
}
