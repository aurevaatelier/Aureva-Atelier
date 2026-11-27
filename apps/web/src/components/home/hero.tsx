import Image from 'next/image';
import Link from 'next/link';
import { ArrowRightIcon } from '@/components/icons';
import { HERO_IMAGE } from '@/lib/site';

export interface HeroPick {
  src: string;
  alt: string;
  href: string;
}

/**
 * Editorial hero. With HERO_IMAGE configured it is a single full-bleed photograph; until then it
 * is composed from two real catalogue photographs so nothing is invented or stock.
 */
export function Hero({ picks, collectionHref }: { picks: HeroPick[]; collectionHref: string }) {
  const copy = (
    <>
      <p className="eyebrow">Aureva Atelier</p>
      <h1
        id="hero-title"
        className="mt-5 text-[2.6rem] leading-[1.05] sm:text-6xl lg:text-[clamp(3rem,4.6vw,4.75rem)]"
      >
        Elegance woven in <em className="text-champagne-600 font-normal italic">every detail</em>
      </h1>
      <p className="text-cocoa-400 mt-6 max-w-md text-base leading-relaxed">
        Chikankari and contemporary Indian ethnic wear, designed to be worn often and kept for
        years.
      </p>
      <div className="mt-9 flex flex-wrap items-center gap-x-8 gap-y-4">
        <Link
          href={collectionHref}
          className="tracking-luxe bg-cocoa-500 text-ivory-50 hover:bg-cocoa-600 inline-flex h-12 items-center px-8 text-[11px] font-medium uppercase transition-colors duration-300"
        >
          Shop the collection
        </Link>
        <Link
          href="/about-us"
          className="tracking-luxe text-cocoa-500 hover:text-champagne-600 group inline-flex min-h-11 items-center gap-2 text-[11px] font-medium uppercase transition-colors"
        >
          Discover our story
          <ArrowRightIcon size={14} className="transition-transform group-hover:translate-x-1" />
        </Link>
      </div>
    </>
  );

  return (
    <section aria-labelledby="hero-title">
      {HERO_IMAGE ? (
        <div className="relative isolate min-h-[520px] lg:h-[clamp(520px,calc(100svh-190px),720px)]">
          <Image
            src={HERO_IMAGE.src}
            alt={HERO_IMAGE.alt}
            fill
            priority
            sizes="100vw"
            className="-z-10 object-cover"
          />
          <div
            aria-hidden
            className="from-ivory/90 via-ivory/55 absolute inset-0 -z-10 bg-gradient-to-r to-transparent"
          />
          <div className="mx-auto flex h-full w-full max-w-[1440px] items-center px-5 py-16 sm:px-8 lg:px-12">
            <div className="max-w-xl">{copy}</div>
          </div>
        </div>
      ) : (
        <div className="bg-ivory-300/60 grid lg:h-[clamp(520px,calc(100svh-190px),700px)] lg:grid-cols-[5fr_7fr]">
          {/* Mobile: photographs first, copy beneath */}
          <div className="order-2 flex flex-col justify-center px-5 py-10 sm:px-8 lg:order-1 lg:py-0 lg:pl-[max(3rem,calc((100vw-1440px)/2+3rem))] lg:pr-14">
            {copy}
          </div>
          <ul className="order-1 grid grid-cols-2 gap-2 p-2 sm:gap-3 sm:p-3 lg:order-2 lg:h-full lg:p-0 lg:pl-0">
            {picks.slice(0, 2).map((p, i) => (
              <li key={p.src} className="relative">
                <Link
                  href={p.href}
                  className="bg-ivory-300 group relative block aspect-[3/4] overflow-hidden lg:aspect-auto lg:h-full"
                >
                  <Image
                    src={p.src}
                    alt={p.alt}
                    fill
                    priority={i === 0}
                    sizes="(min-width:1024px) 29vw, 50vw"
                    className="object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.03]"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className="border-cocoa-100/60 text-cocoa-400 tracking-luxe flex flex-wrap items-center justify-center gap-x-10 gap-y-2 border-b px-5 py-4 text-[10px] uppercase">
        <li>Complimentary shipping above ₹2,999</li>
        <li aria-hidden className="bg-champagne-400 hidden size-1 rotate-45 sm:block" />
        <li>Cash on delivery</li>
      </ul>
    </section>
  );
}
