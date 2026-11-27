import Link from 'next/link';
import type { ProductSummary } from '@aureva/shared';
import { colorways } from '@/lib/catalog';
import { ProductCard } from '@/components/product/product-card';
import { Reveal } from '@/components/ui/reveal';
import { SectionHeading } from './section-heading';

export function NewArrivals({ products }: { products: ProductSummary[] }) {
  if (products.length === 0) return null;
  return (
    <section aria-labelledby="new-arrivals-title" className="bg-ivory-100 py-16 lg:py-24">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-12">
        <Reveal>
          <SectionHeading
            eyebrow="Just in"
            title={<span id="new-arrivals-title">New Arrivals</span>}
            description="Discover the latest expressions of timeless Indian craftsmanship."
          />
        </Reveal>
        <ul className="mt-12 grid grid-cols-2 gap-x-3 gap-y-10 sm:gap-x-5 lg:mt-14 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-14">
          {/* One card per colourway: each has its own name, image and sizes. */}
          {colorways(products)
            .slice(0, 8)
            .map(({ product, color }, i) => (
              <Reveal as="li" key={`${product.id}-${color.slug}`} delay={(i % 4) * 70}>
                <ProductCard product={product} colorSlug={color.slug} priority={i < 4} />
              </Reveal>
            ))}
        </ul>
        <div className="mt-14 text-center">
          <Link
            href="/new-arrivals"
            className="tracking-luxe border-cocoa-500 text-cocoa-500 hover:bg-cocoa-500 hover:text-ivory-50 inline-flex h-12 items-center border px-8 text-[11px] font-medium uppercase transition-colors duration-300"
          >
            View all new arrivals
          </Link>
        </div>
      </div>
    </section>
  );
}
