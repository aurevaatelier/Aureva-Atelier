import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PublicHomepage, ResolvedSlot } from '@aureva/shared';
import { ArrowRightIcon } from '@/components/icons';
import type { CatalogPick } from '@/lib/homepage';
import { cn } from '@/lib/cn';
import { MediaFrame } from './media-frame';

type HeroData = PublicHomepage['hero'];

/** Wraps media in a link when it has a destination (catalogue photos link to their product). */
function Frame({
  slot,
  catalog,
  className,
  children,
}: {
  slot: ResolvedSlot;
  catalog: CatalogPick | null;
  className: string;
  children: ReactNode;
}) {
  const href = slot.href ?? catalog?.href ?? null;
  const cls = cn('bg-ivory-300 group relative block overflow-hidden', className);
  return href ? (
    <Link href={href} className={cls}>
      {children}
    </Link>
  ) : (
    <div className={cls}>{children}</div>
  );
}

const zoom = 'transition-transform duration-[1200ms] ease-out group-hover:scale-[1.03]';

/**
 * Editorial hero, managed from the admin (Homepage Management). The default layout - copy on the
 * left, two photographs on the right - is the original design; the other layouts reuse the same
 * typography, palette and proportions.
 */
export function Hero({ hero, catalog }: { hero: HeroData; catalog: (CatalogPick | null)[] }) {
  const centred = hero.textAlign === 'center';
  const headingText = (
    <>
      {hero.heading}
      {hero.headingHighlight && (
        <>
          {' '}
          <em className="text-champagne-600 font-normal italic">{hero.headingHighlight}</em>
        </>
      )}
    </>
  );

  const copy = (
    <div className={cn(centred && 'flex flex-col items-center text-center')}>
      {hero.eyebrow && <p className="eyebrow">{hero.eyebrow}</p>}
      <h1
        id="hero-title"
        className="mt-5 text-[2.6rem] leading-[1.05] sm:text-6xl lg:text-[clamp(3rem,4.6vw,4.75rem)]"
      >
        {headingText}
      </h1>
      {hero.description && (
        <p className="text-cocoa-400 mt-6 max-w-md text-base leading-relaxed">{hero.description}</p>
      )}
      {(hero.primaryCta || hero.secondaryCta) && (
        <div
          className={cn(
            'mt-9 flex flex-wrap items-center gap-x-8 gap-y-4',
            centred && 'justify-center',
          )}
        >
          {hero.primaryCta && (
            <Link
              href={hero.primaryCta.href}
              className="tracking-luxe bg-cocoa-500 text-ivory-50 hover:bg-cocoa-600 inline-flex h-12 items-center px-8 text-[11px] font-medium uppercase transition-colors duration-300"
            >
              {hero.primaryCta.label}
            </Link>
          )}
          {hero.secondaryCta && (
            <Link
              href={hero.secondaryCta.href}
              className="tracking-luxe text-cocoa-500 hover:text-champagne-600 group inline-flex min-h-11 items-center gap-2 text-[11px] font-medium uppercase transition-colors"
            >
              {hero.secondaryCta.label}
              <ArrowRightIcon
                size={14}
                className="transition-transform group-hover:translate-x-1"
              />
            </Link>
          )}
        </div>
      )}
    </div>
  );
  // The page always has one h1, even when the admin hides the hero text.
  const hiddenTitle = !hero.showText && (
    <h1 id="hero-title" className="sr-only">
      {headingText}
    </h1>
  );

  const slots = hero.slots;
  const full = hero.layout.startsWith('full-');
  const has = (i: number) => !!slots[i] && (!!slots[i]!.desktop || !!catalog[i]);

  let body: ReactNode;
  if (full) {
    const slot = slots[0];
    body = (
      <div className="relative isolate min-h-[520px] lg:h-[clamp(520px,calc(100svh-190px),720px)]">
        {slot && has(0) && (
          <div className="absolute inset-0 -z-10">
            <MediaFrame slot={slot} catalog={catalog[0]} sizes="100vw" priority />
          </div>
        )}
        {hero.showText && (
          <div
            aria-hidden
            className="from-ivory/95 via-ivory/60 lg:from-ivory/90 lg:via-ivory/55 absolute inset-0 -z-10 bg-gradient-to-t to-transparent lg:bg-gradient-to-r"
          />
        )}
        <div
          className={cn(
            'mx-auto flex h-full min-h-[520px] w-full max-w-[1440px] items-end px-5 py-12 sm:px-8 lg:min-h-0 lg:items-center lg:px-12 lg:py-16',
            centred && 'justify-center',
          )}
        >
          {hero.showText ? <div className="max-w-xl">{copy}</div> : hiddenTitle}
        </div>
      </div>
    );
  } else {
    const count = slots.length;
    const media =
      count === 2 ? (
        <ul
          className={cn(
            'grid grid-cols-2 gap-2 p-2 sm:gap-3 sm:p-3 lg:h-full lg:p-0 lg:pl-0',
            hero.showText && 'order-1 lg:order-2',
          )}
        >
          {slots.map((slot, i) => (
            <li key={i} className="relative">
              <Frame
                slot={slot}
                catalog={catalog[i] ?? null}
                className="aspect-[3/4] lg:aspect-auto lg:h-full"
              >
                {has(i) && (
                  <MediaFrame
                    slot={slot}
                    catalog={catalog[i]}
                    priority={i === 0}
                    sizes={hero.showText ? '(min-width:1024px) 29vw, 50vw' : '50vw'}
                    mobileSizes="50vw"
                    className={zoom}
                  />
                )}
              </Frame>
            </li>
          ))}
        </ul>
      ) : (
        <div className={cn('p-2 sm:p-3 lg:h-full lg:p-0', hero.showText && 'order-1 lg:order-2')}>
          {slots[0] && (
            <Frame
              slot={slots[0]}
              catalog={catalog[0] ?? null}
              className="aspect-[4/5] sm:aspect-[16/11] lg:aspect-auto lg:h-full"
            >
              {has(0) && (
                <MediaFrame
                  slot={slots[0]}
                  catalog={catalog[0]}
                  priority
                  sizes={hero.showText ? '(min-width:1024px) 58vw, 100vw' : '100vw'}
                  className={zoom}
                />
              )}
            </Frame>
          )}
        </div>
      );

    body = hero.showText ? (
      <div className="bg-ivory-300/60 grid lg:h-[clamp(520px,calc(100svh-190px),700px)] lg:grid-cols-[5fr_7fr]">
        {/* Mobile: media first, copy beneath */}
        <div className="order-2 flex flex-col justify-center px-5 py-10 sm:px-8 lg:order-1 lg:py-0 lg:pl-[max(3rem,calc((100vw-1440px)/2+3rem))] lg:pr-14">
          {copy}
        </div>
        {media}
      </div>
    ) : (
      <div className="bg-ivory-300/60 lg:h-[clamp(520px,calc(100svh-190px),700px)]">
        {hiddenTitle}
        {media}
      </div>
    );
  }

  return (
    <section aria-labelledby="hero-title">
      {body}
      {hero.highlights.length > 0 && (
        <ul className="border-cocoa-100/60 text-cocoa-400 tracking-luxe flex flex-wrap items-center justify-center gap-x-10 gap-y-2 border-b px-5 py-4 text-[10px] uppercase">
          {hero.highlights.map((h, i) => (
            <li key={h} className="flex items-center gap-x-10">
              {i > 0 && (
                <span aria-hidden className="bg-champagne-400 hidden size-1 rotate-45 sm:block" />
              )}
              {h}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
