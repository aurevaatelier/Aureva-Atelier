import Image from 'next/image';
import Link from 'next/link';
import type { CollectionSummary } from '@aureva/shared';
import { ArrowRightIcon } from '@/components/icons';
import { Price } from '@/components/product/price';
import { Button } from '@/components/ui/button';
import { colorways, productHref } from '@/lib/catalog';

/**
 * Editorial homepage section for a summer collection. Everything is read from the API: the
 * heading from the collection name, the subtitle from its tagline, the cards from its published
 * products. If the collection is hidden or has nothing published, the page simply omits it.
 */
export function AvaCollection({ collection }: { collection: CollectionSummary }) {
  const items = colorways(collection.products);
  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby="ava-title"
      className="bg-[linear-gradient(180deg,#F6EEE3_0%,#EFE2D1_100%)] py-16 lg:py-24"
    >
      <div className="container-luxe">
        <div className="mx-auto max-w-2xl text-center">
          <p className="eyebrow">Summer edit</p>
          <h2
            id="ava-title"
            className="mt-4 text-4xl uppercase leading-[1.1] tracking-[0.14em] sm:text-5xl lg:text-6xl"
          >
            The {collection.name}
          </h2>
          {collection.tagline && (
            <p className="font-display text-cocoa-400 mt-5 text-xl italic sm:text-2xl">
              {collection.tagline}
            </p>
          )}
          <div aria-hidden className="mt-6 flex items-center justify-center gap-3">
            <span className="bg-champagne-400 h-px w-10" />
            <span className="bg-champagne-400 size-1.5 rotate-45" />
            <span className="bg-champagne-400 h-px w-10" />
          </div>
        </div>

        <ul className="mt-14 grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:mt-20 lg:grid-cols-3">
          {items.map(({ product, color }, i) => (
            <li key={`${product.id}-${color.slug}`} className={i === 1 ? 'lg:mt-14' : undefined}>
              <Link href={productHref(product.slug, color.slug)} className="group block">
                <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
                  <Image
                    src={color.imageUrl}
                    alt={color.images[0]?.alt ?? color.title}
                    fill
                    sizes="(min-width:1024px) 30vw, (min-width:640px) 45vw, 92vw"
                    className="object-cover transition-transform duration-[1100ms] ease-out group-hover:scale-[1.04]"
                  />
                  <span
                    aria-hidden
                    className="border-ivory-50/80 pointer-events-none absolute inset-4 border opacity-0 transition-opacity duration-500 group-hover:opacity-100"
                  />
                </div>
                <div className="pt-5 text-center">
                  <p className="eyebrow">{color.name}</p>
                  <h3 className="mt-1.5 text-2xl">{product.name}</h3>
                  {product.regularPrice !== null && (
                    <Price
                      regularPrice={product.regularPrice}
                      salePrice={product.salePrice}
                      className="mt-1.5"
                    />
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>

        <div className="mt-16 text-center">
          <Link href={`/collections/${collection.slug}`}>
            <Button size="lg">
              Explore the collection <ArrowRightIcon size={14} />
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
