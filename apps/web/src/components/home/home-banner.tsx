import Link from 'next/link';
import type { ResolvedBanner } from '@aureva/shared';
import { ArrowRightIcon } from '@/components/icons';
import { Reveal } from '@/components/ui/reveal';
import { cn } from '@/lib/cn';
import { MediaFrame } from './media-frame';

/**
 * An admin-managed editorial banner. Media is lazy (banners sit below the hero); videos only load
 * when scrolled into view. Text is plain text from the CMS, rendered as text.
 */
export function HomeBanner({ banner }: { banner: ResolvedBanner }) {
  const titleId = `banner-${banner.id}`;
  const centred = banner.textAlign === 'center';
  const hasText = !!(banner.heading || banner.description || banner.cta);
  const media = banner.media?.desktop ? banner.media : null;

  const text = hasText && (
    <div className={cn('max-w-xl', centred && 'mx-auto text-center')}>
      {banner.heading && (
        <h2 id={titleId} className="text-4xl leading-tight sm:text-5xl">
          {banner.heading}
        </h2>
      )}
      {banner.description && (
        <p className="text-cocoa-400 mt-5 text-[15px] leading-relaxed">{banner.description}</p>
      )}
      {banner.cta && (
        <Link
          href={banner.cta.href}
          className="tracking-luxe text-cocoa-500 hover:text-champagne-600 border-cocoa-200 hover:border-champagne-400 group mt-7 inline-flex min-h-11 items-center gap-3 border-b pb-1 text-[11px] font-medium uppercase transition-colors"
        >
          {banner.cta.label}
          <ArrowRightIcon size={14} className="transition-transform group-hover:translate-x-1" />
        </Link>
      )}
    </div>
  );

  if (banner.layout === 'split') {
    return (
      <section
        aria-labelledby={banner.heading ? titleId : undefined}
        aria-label={banner.heading ? undefined : banner.title}
        className="mx-auto w-full max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 lg:py-24"
      >
        <div className="grid items-center gap-10 md:grid-cols-2 lg:gap-20">
          <div
            className={cn(
              'bg-ivory-300 relative aspect-[4/5] overflow-hidden',
              banner.mediaPosition === 'right' && 'md:order-2',
            )}
          >
            {media && (
              <MediaFrame
                slot={media}
                sizes="(min-width:1440px) 640px, (min-width:768px) 45vw, 100vw"
              />
            )}
          </div>
          {text && <Reveal>{text}</Reveal>}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={banner.heading ? titleId : undefined}
      aria-label={banner.heading ? undefined : banner.title}
      className="bg-ivory-300 relative isolate min-h-[480px] overflow-hidden md:aspect-[21/9] md:max-h-[720px] md:min-h-0 md:w-full"
    >
      {media && (
        <div className="absolute inset-0 -z-10">
          <MediaFrame slot={media} sizes="100vw" />
        </div>
      )}
      {text && (
        <>
          <div
            aria-hidden
            className="from-ivory/95 via-ivory/60 md:from-ivory/85 md:via-ivory/40 absolute inset-0 -z-10 bg-gradient-to-t to-transparent md:bg-gradient-to-r"
          />
          <div className="mx-auto flex h-full min-h-[480px] w-full max-w-[1440px] items-end px-5 py-12 sm:px-8 md:min-h-0 md:items-center lg:px-12">
            <div className={cn(centred && 'w-full')}>{text}</div>
          </div>
        </>
      )}
    </section>
  );
}
