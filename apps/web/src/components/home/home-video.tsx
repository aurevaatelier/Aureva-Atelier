'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { ResolvedAsset } from '@aureva/shared';
import { cn } from '@/lib/cn';

const PHONE = '(max-width: 767px)';

/**
 * Cinematic background video over an always-present still (the poster), so nothing shifts while it
 * loads and the still remains if the video cannot play.
 *
 * - Nothing is downloaded until the frame is on screen; it pauses whenever it leaves the viewport.
 * - Always muted and inline, without browser controls or fullscreen; one accessible play/pause.
 * - With reduced motion preferred (or autoplay off) it waits for the visitor to press play.
 * - Phones get the mobile asset (or the 720px rendition), never the original upload.
 */
export function HomeVideo({
  desktop,
  mobile,
  label,
  style,
  autoplay,
  loop,
  still,
}: {
  desktop: ResolvedAsset;
  mobile: ResolvedAsset | null;
  label: string;
  style: CSSProperties;
  autoplay: boolean;
  loop: boolean;
  /** server-rendered poster / image layer (responsive, priority-aware) */
  still: ReactNode;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const userPaused = useRef(false);
  const visible = useRef(false);

  useEffect(() => {
    const phone = window.matchMedia(PHONE).matches;
    const active = phone && mobile ? mobile : desktop;
    if (active.kind !== 'video' || !active.video) return; // an image fits this screen better
    const chosen = phone ? active.video.mobileSrc : active.video.desktopSrc;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !autoplay) userPaused.current = true;

    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        visible.current = !!entry?.isIntersecting;
        if (visible.current) {
          setSrc((s) => s ?? chosen);
          if (!userPaused.current) void el.play().catch(() => setPlaying(false));
        } else if (!el.paused) {
          el.pause();
        }
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    // Hidden tab: stop decoding.
    const onVis = () => {
      if (document.hidden) el.pause();
      else if (visible.current && !userPaused.current) void el.play().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [desktop, mobile, autoplay]);

  // Start once the source is attached (first time it scrolls into view).
  useEffect(() => {
    const el = ref.current;
    if (src && el && visible.current && !userPaused.current) void el.play().catch(() => undefined);
  }, [src]);

  function toggle() {
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      userPaused.current = false;
      if (!src) {
        const phone = window.matchMedia(PHONE).matches;
        const active = phone && mobile ? mobile : desktop;
        setSrc(phone ? active.video!.mobileSrc : active.video!.desktopSrc);
      } else void el.play().catch(() => setFailed(true));
    } else {
      userPaused.current = true;
      el.pause();
    }
  }

  const hasVideoHere = desktop.kind === 'video' || mobile?.kind === 'video';

  return (
    <>
      {still}
      {!failed && hasVideoHere && (
        <video
          ref={ref}
          src={src ?? undefined}
          muted
          playsInline
          loop={loop}
          preload="none"
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload nofullscreen noremoteplayback"
          aria-label={label || undefined}
          aria-hidden={label ? undefined : true}
          onPlaying={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setFailed(true)}
          className={cn(
            'absolute inset-0 h-full w-full transition-opacity duration-700',
            playing ? 'opacity-100' : 'opacity-0',
            // the mobile asset may be an image: then the video is desktop-only (and vice versa)
            desktop.kind !== 'video' && 'md:hidden',
            mobile && mobile.kind !== 'video' && 'max-md:hidden',
          )}
          style={style}
        />
      )}
      {!failed && hasVideoHere && (
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? 'Pause background video' : 'Play background video'}
          className={cn(
            'bg-ivory-50/80 text-cocoa-600 hover:bg-ivory-50 focus-visible:outline-champagne-500 absolute bottom-3 right-3 z-10 flex size-10 items-center justify-center rounded-full backdrop-blur-sm transition-colors focus-visible:outline focus-visible:outline-2',
            desktop.kind !== 'video' && 'md:hidden',
            mobile && mobile.kind !== 'video' && 'max-md:hidden',
          )}
        >
          {playing ? (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="currentColor">
              <rect x="2.5" y="2" width="3" height="10" />
              <rect x="8.5" y="2" width="3" height="10" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden fill="currentColor">
              <path d="M3.5 2v10l8.5-5z" />
            </svg>
          )}
        </button>
      )}
    </>
  );
}
