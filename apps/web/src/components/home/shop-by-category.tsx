import Image from 'next/image';
import Link from 'next/link';
import type { CategorySummary } from '@aureva/shared';
import { ArrowRightIcon } from '@/components/icons';
import { Reveal } from '@/components/ui/reveal';
import { SectionHeading } from './section-heading';

/** Editorial category tiles. Only categories that exist in the catalogue are shown. */
export function ShopByCategory({ categories }: { categories: CategorySummary[] }) {
  const items = categories.filter((c) => c.imageUrl);
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="categories-title"
      className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 lg:py-24"
    >
      <Reveal>
        <SectionHeading
          eyebrow="Shop by category"
          title={<span id="categories-title">Find your signature</span>}
        />
      </Reveal>
      <ul
        className={`mt-12 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:mt-14 lg:gap-5 ${
          items.length >= 3 ? 'lg:grid-cols-3' : ''
        }`}
      >
        {items.map((c, i) => (
          <Reveal as="li" key={c.id} delay={i * 90}>
            <Link href={`/${c.slug}`} className="group relative block aspect-[4/5] overflow-hidden">
              <Image
                src={c.imageUrl!}
                alt=""
                fill
                sizes="(min-width:1024px) 31vw, (min-width:640px) 48vw, 100vw"
                className="object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04]"
              />
              <div
                aria-hidden
                className="from-cocoa-800/70 via-cocoa-800/10 absolute inset-0 bg-gradient-to-t to-transparent"
              />
              <div className="absolute inset-x-0 bottom-0 p-6 text-center sm:p-7">
                <h3 className="!text-ivory-50 text-2xl uppercase tracking-[0.14em] sm:text-[1.7rem]">
                  {c.name}
                </h3>
                <span className="tracking-luxe text-ivory-100 group-hover:border-champagne-300 mt-3 inline-flex items-center gap-2 border-b border-transparent pb-0.5 text-[10px] font-medium uppercase transition-colors duration-300">
                  Discover
                  <ArrowRightIcon
                    size={13}
                    className="transition-transform duration-300 group-hover:translate-x-1"
                  />
                </span>
              </div>
              <span className="sr-only">{c.name}</span>
            </Link>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}
