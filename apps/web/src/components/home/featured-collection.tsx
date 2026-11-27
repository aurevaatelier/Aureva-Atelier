import Image from 'next/image';
import Link from 'next/link';
import type { CollectionSummary } from '@aureva/shared';
import { colorways, productHref } from '@/lib/catalog';
import { Price } from '@/components/product/price';
import { Reveal } from '@/components/ui/reveal';

/** The featured collection: deliberately dark and image-led so it reads apart from New Arrivals. */
export function FeaturedCollection({ collection }: { collection: CollectionSummary }) {
  const picks = colorways(collection.products).slice(0, 3);
  return (
    <section aria-labelledby="collection-title" className="bg-cocoa-700 text-ivory-100">
      <div className="mx-auto grid w-full max-w-[1440px] items-stretch lg:grid-cols-[7fr_5fr]">
        <div className="bg-cocoa-600 relative order-1 aspect-[16/11] lg:aspect-auto lg:min-h-[620px]">
          {collection.imageUrl && (
            <Image
              src={collection.imageUrl}
              alt={`${collection.name} collection`}
              fill
              sizes="(min-width:1440px) 800px, (min-width:1024px) 58vw, 100vw"
              className="object-cover"
            />
          )}
        </div>

        <Reveal className="order-2 flex flex-col justify-center px-6 py-12 sm:px-10 lg:px-14 lg:py-16">
          <p className="eyebrow !text-champagne-300">Featured collection</p>
          <h2
            id="collection-title"
            className="!text-ivory-50 mt-4 break-words text-5xl uppercase leading-none tracking-[0.16em] sm:text-6xl"
          >
            {collection.name}
          </h2>
          {collection.tagline && (
            <p className="font-display text-champagne-200 mt-4 text-xl italic">
              {collection.tagline}
            </p>
          )}
          {collection.description && (
            <p className="text-ivory-300/80 mt-5 max-w-md text-[15px] leading-relaxed">
              {collection.description}
            </p>
          )}

          {picks.length > 0 && (
            <ul className="border-ivory-200/15 divide-ivory-200/15 mt-8 divide-y border-y">
              {picks.map(({ product, color }) => (
                <li key={`${product.id}-${color.slug}`}>
                  <Link
                    href={productHref(product.slug, color.slug)}
                    className="group flex items-center gap-4 py-3"
                  >
                    <span className="bg-cocoa-600 relative block h-16 w-12 shrink-0 overflow-hidden">
                      <Image
                        src={color.imageUrl}
                        alt=""
                        fill
                        sizes="48px"
                        className="object-cover transition-transform duration-500 group-hover:scale-110"
                      />
                    </span>
                    <span className="flex-1">
                      <span className="font-display text-ivory-50 group-hover:text-champagne-200 block text-lg leading-tight transition-colors">
                        {color.title}
                      </span>
                      <Price
                        regularPrice={product.regularPrice}
                        salePrice={product.salePrice}
                        className="!text-ivory-300/80 mt-0.5 text-sm"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <Link
            href={`/collections/${collection.slug}`}
            className="tracking-luxe bg-champagne-400 text-cocoa-800 hover:bg-champagne-300 mt-9 inline-flex h-12 w-fit items-center px-8 text-[11px] font-medium uppercase transition-colors duration-300"
          >
            Shop the collection
          </Link>
        </Reveal>
      </div>
    </section>
  );
}
