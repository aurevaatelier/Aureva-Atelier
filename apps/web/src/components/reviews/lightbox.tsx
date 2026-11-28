'use client';

/* eslint-disable @next/next/no-img-element -- signed Cloudinary URLs at fixed sizes */
import { useEffect, useRef } from 'react';
import type { GalleryPhoto } from '@aureva/shared';
import { Overlay } from '@/components/ui/overlay';
import { Stars } from './stars';

/**
 * Full-screen viewer for customer photos: arrow keys / buttons / swipe to move, Esc or the close
 * button to leave. Shows the review each photo belongs to. Focus is trapped by the native dialog.
 */
export function Lightbox({
  photos,
  index,
  onIndex,
  onClose,
}: {
  photos: GalleryPhoto[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const open = index !== null && !!photos[index];
  const touch = useRef<number | null>(null);
  const n = photos.length;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') onIndex(((index ?? 0) + 1) % n);
      if (e.key === 'ArrowLeft') onIndex(((index ?? 0) - 1 + n) % n);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, index, n, onIndex]);

  const p = open ? photos[index!]! : null;

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label="Customer photo"
      className="backdrop:bg-cocoa-800/90 m-0 h-full max-h-none w-full max-w-none bg-transparent"
    >
      {p && (
        <div
          className="text-ivory-50 relative flex h-full w-full flex-col lg:flex-row"
          onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
          onTouchEnd={(e) => {
            const start = touch.current;
            const end = e.changedTouches[0]?.clientX;
            touch.current = null;
            if (start === null || end === undefined || Math.abs(end - start) < 40) return;
            onIndex(end < start ? (index! + 1) % n : (index! - 1 + n) % n);
          }}
        >
          <div className="relative flex min-h-0 flex-1 items-center justify-center p-4 sm:p-10">
            <img
              key={p.id}
              src={p.largeUrl}
              srcSet={`${p.mediumUrl} 800w, ${p.largeUrl} 1600w`}
              sizes="(min-width:1024px) 70vw, 100vw"
              alt={`Customer photo ${index! + 1} of ${n}${p.review.title ? `: ${p.review.title}` : ''}`}
              className="max-h-full max-w-full object-contain"
            />
            {n > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => onIndex((index! - 1 + n) % n)}
                  aria-label="Previous photo"
                  className="bg-ivory-50/15 hover:bg-ivory-50/30 absolute left-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => onIndex((index! + 1) % n)}
                  aria-label="Next photo"
                  className="bg-ivory-50/15 hover:bg-ivory-50/30 absolute right-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full"
                >
                  ›
                </button>
              </>
            )}
          </div>
          <aside className="bg-cocoa-800/80 max-h-[38vh] overflow-y-auto p-5 text-sm lg:max-h-none lg:w-80 lg:p-8">
            <p
              className="text-ivory-200 text-[11px] uppercase tracking-[0.18em]"
              aria-live="polite"
            >
              {index! + 1} / {n}
            </p>
            <Stars value={p.review.rating} className="mt-3" />
            {p.review.title && <p className="font-display mt-2 text-xl">{p.review.title}</p>}
            <p className="text-ivory-100 mt-2 whitespace-pre-line leading-relaxed">
              {p.review.body}
            </p>
            <p className="text-ivory-200 mt-3 text-xs">{p.review.author} · Verified purchase</p>
          </aside>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo viewer"
            className="bg-ivory-50/15 hover:bg-ivory-50/30 absolute right-3 top-3 flex size-11 items-center justify-center rounded-full"
          >
            ✕
          </button>
        </div>
      )}
    </Overlay>
  );
}
