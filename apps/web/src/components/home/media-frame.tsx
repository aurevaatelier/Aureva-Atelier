import Image, { getImageProps } from 'next/image';
import type { CSSProperties } from 'react';
import { preload } from 'react-dom';
import type { ResolvedAsset, ResolvedSlot } from '@aureva/shared';
import type { CatalogPick } from '@/lib/homepage';
import { loaderFor, mediaStyle } from '@/lib/homepage';
import { cn } from '@/lib/cn';
import { HomeVideo } from './home-video';

/** The still for an asset: the image itself, or the video's poster. */
const stillOf = (a: ResolvedAsset) =>
  a.kind === 'video' && a.video ? a.video.poster : { src: a.src, width: a.width, height: a.height };

/**
 * Responsive <img> props computed on the server (getImageProps is a pure function), so Cloudinary
 * URLs can use their own loader without passing a function to a client component.
 */
function imgProps(
  src: string,
  alt: string,
  sizes: string,
  priority: boolean,
  style: CSSProperties,
) {
  return getImageProps({ src, alt, sizes, fill: true, priority, style, loader: loaderFor(src) })
    .props;
}

/**
 * Fills its (positioned, sized) parent with one homepage media slot. The parent owns the aspect
 * ratio, so loading never shifts the layout. Images are art-directed: phones download the mobile
 * asset when one is set and never the desktop one.
 */
export function MediaFrame({
  slot,
  catalog,
  sizes,
  mobileSizes = '100vw',
  priority = false,
  className,
}: {
  slot: ResolvedSlot;
  catalog?: CatalogPick | null;
  sizes: string;
  mobileSizes?: string;
  priority?: boolean;
  className?: string;
}) {
  const style = mediaStyle(slot);
  const imgClass = cn('absolute inset-0 h-full w-full', className);

  if (catalog) {
    // Catalogue photographs render exactly as before (Next's optimiser, same sizes).
    return (
      <Image
        src={catalog.src}
        alt={slot.alt || catalog.alt}
        fill
        priority={priority}
        sizes={sizes}
        className={cn('object-cover', className)}
        style={style}
      />
    );
  }
  const desktop = slot.desktop;
  if (!desktop) return null;
  const mobile = slot.mobile;
  const alt = slot.alt;
  const stillAlt = desktop.kind === 'video' ? '' : alt;

  const d = imgProps(stillOf(desktop).src, stillAlt, sizes, priority, style);
  const mStill = mobile ? stillOf(mobile) : null;
  const m = mStill ? imgProps(mStill.src, stillAlt, mobileSizes, priority, style) : null;

  // Preload the hero still. With a separate phone asset the <img> itself carries
  // fetchpriority=high instead, so no device downloads a still it will not show.
  if (priority && !m) {
    preload(d.src, {
      as: 'image',
      imageSrcSet: d.srcSet,
      imageSizes: sizes,
      fetchPriority: 'high',
    });
  }

  /* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- responsive props from getImageProps (alt included) */
  const still = m ? (
    // <picture>: the browser fetches exactly one of the two.
    <picture>
      <source media="(min-width: 768px)" srcSet={d.srcSet} sizes={sizes} />
      <img {...m} className={imgClass} />
    </picture>
  ) : (
    <img {...d} className={imgClass} />
  );
  /* eslint-enable @next/next/no-img-element, jsx-a11y/alt-text */

  if (desktop.kind !== 'video' && mobile?.kind !== 'video') return still;
  return (
    <HomeVideo
      desktop={desktop}
      mobile={mobile}
      label={alt}
      style={style}
      autoplay={slot.autoplay}
      loop={slot.loop}
      still={still}
    />
  );
}
