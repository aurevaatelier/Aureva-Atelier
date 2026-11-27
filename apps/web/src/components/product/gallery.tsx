'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { GalleryImage } from '@aureva/shared';
import { Overlay } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';

/**
 * Gallery for one colourway: a single prominent image (whole garment, never cropped) with a
 * thumbnail strip beneath it. On phones the same slides become a swipeable row with a counter.
 * Clicking the image opens a full-screen viewer with next/previous navigation.
 */
export function Gallery({
  images,
  priority = true,
}: {
  images: GalleryImage[];
  priority?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [viewer, setViewer] = useState<number | null>(null);
  const track = useRef<HTMLUListElement>(null);

  // Phones: keep the active index in step with the swipe position.
  const onScroll = useCallback(() => {
    const el = track.current;
    if (el && el.clientWidth > 0) setIndex(Math.round(el.scrollLeft / el.clientWidth));
  }, []);

  if (images.length === 0) return null;

  return (
    <div
      aria-roledescription="carousel"
      aria-label="Product images"
      className="lg:mx-auto lg:w-full lg:max-w-[560px]"
    >
      <div className="bg-ivory-300/70 relative overflow-hidden lg:aspect-square">
        <ul
          ref={track}
          onScroll={onScroll}
          className={cn(
            'flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain lg:block lg:h-full lg:overflow-visible',
            '[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          )}
        >
          {images.map((img, i) => (
            <li
              key={img.url}
              aria-roledescription="slide"
              aria-label={`Image ${i + 1} of ${images.length}`}
              className={cn(
                'aspect-square w-full shrink-0 snap-center lg:aspect-auto lg:h-full',
                i !== index && 'lg:hidden',
              )}
            >
              <button
                type="button"
                onClick={() => setViewer(i)}
                aria-label={`Open image ${i + 1} of ${images.length} full screen`}
                className="group relative block h-full w-full cursor-pointer overflow-hidden"
              >
                <Image
                  src={img.url}
                  alt={img.alt}
                  fill
                  priority={priority && i === 0}
                  sizes="(min-width:1024px) 52vw, 100vw"
                  className="animate-fade-in object-contain p-2"
                />
              </button>
            </li>
          ))}
        </ul>

        {images.length > 1 && (
          <span
            aria-hidden
            className="tracking-luxe bg-ivory-50/80 text-cocoa-500 absolute bottom-3 right-3 px-2 py-1 text-[10px] lg:hidden"
          >
            {index + 1} / {images.length}
          </span>
        )}
      </div>

      {images.length > 1 && (
        <>
          <ul className="mt-3 hidden gap-2.5 overflow-x-auto lg:flex" aria-label="Choose image">
            {images.map((img, i) => (
              <li key={img.url} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Show image ${i + 1} of ${images.length}`}
                  aria-current={i === index}
                  className={cn(
                    'bg-ivory-300/70 relative block h-[84px] w-[68px] overflow-hidden border transition-all duration-200',
                    i === index
                      ? 'border-champagne-500'
                      : 'border-cocoa-100/60 opacity-70 hover:opacity-100',
                  )}
                >
                  <Image src={img.url} alt="" fill sizes="68px" className="object-cover" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-center gap-1.5 lg:hidden" aria-hidden>
            {images.map((img, i) => (
              <span
                key={img.url}
                className={cn(
                  'size-1.5 rounded-full transition-colors',
                  i === index ? 'bg-cocoa-500' : 'bg-cocoa-100',
                )}
              />
            ))}
          </div>
        </>
      )}

      <Viewer
        images={images}
        index={viewer}
        onIndex={(i) => {
          setViewer(i);
          if (i !== null) setIndex(i);
        }}
      />
    </div>
  );
}

/** Full-screen viewer: previous/next buttons, arrow keys and a thumbnail strip. */
function Viewer({
  images,
  index,
  onIndex,
}: {
  images: GalleryImage[];
  index: number | null;
  onIndex: (i: number | null) => void;
}) {
  const open = index !== null;
  const count = images.length;

  const go = useCallback(
    (delta: number) => {
      onIndex(index === null ? null : (index + delta + count) % count);
    },
    [index, count, onIndex],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, go]);

  const img = index !== null ? images[index] : undefined;

  return (
    <Overlay
      open={open}
      onClose={() => onIndex(null)}
      label="Product image viewer"
      className="bg-ivory-50 backdrop:bg-cocoa-900/60 m-0 h-dvh max-h-none w-screen max-w-none p-0"
    >
      {img && (
        <div className="relative flex h-full w-full flex-col">
          <div className="flex items-center justify-between px-5 py-4">
            <span className="tracking-luxe text-cocoa-400 text-[11px]">
              {(index ?? 0) + 1} / {count}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onIndex(null)}
                aria-label="Close viewer"
                className="text-cocoa-500 hover:bg-ivory-300 p-2 transition-colors"
              >
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
                  <path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="1.25" />
                </svg>
              </button>
            </div>
          </div>

          <div className="relative mx-auto min-h-0 w-full max-w-5xl flex-1 overflow-hidden">
            <Image
              key={img.url}
              src={img.url}
              alt={img.alt}
              fill
              sizes="(min-width:1024px) 70vw, 100vw"
              className="animate-fade-in object-contain"
            />
          </div>

          {count > 1 && (
            <>
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="Previous image"
                className="bg-ivory-50/90 text-cocoa-600 hover:bg-ivory-200 absolute left-3 top-1/2 -translate-y-1/2 p-3 shadow-sm transition-colors sm:left-6"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M10 2L4 8l6 6" stroke="currentColor" strokeWidth="1.4" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => go(1)}
                aria-label="Next image"
                className="bg-ivory-50/90 text-cocoa-600 hover:bg-ivory-200 absolute right-3 top-1/2 -translate-y-1/2 p-3 shadow-sm transition-colors sm:right-6"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M6 2l6 6-6 6" stroke="currentColor" strokeWidth="1.4" />
                </svg>
              </button>
              <ul className="flex justify-center gap-2 px-4 py-4" aria-label="Choose image">
                {images.map((t, i) => (
                  <li key={t.url}>
                    <button
                      type="button"
                      onClick={() => onIndex(i)}
                      aria-label={`Show image ${i + 1}`}
                      aria-current={i === index}
                      className={cn(
                        'bg-ivory-300 relative block h-16 w-12 overflow-hidden border transition-opacity',
                        i === index
                          ? 'border-champagne-400'
                          : 'border-transparent opacity-60 hover:opacity-100',
                      )}
                    >
                      <Image src={t.url} alt="" fill sizes="48px" className="object-cover" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Overlay>
  );
}
