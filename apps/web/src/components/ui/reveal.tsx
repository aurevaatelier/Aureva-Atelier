'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Fades and lifts its content in once, as it scrolls into view.
 * - Content is fully visible on the server and without JavaScript; it is only hidden after mount,
 *   and only if it starts below the fold.
 * - Does nothing when the visitor prefers reduced motion.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  /** milliseconds, for staggering siblings */
  delay?: number;
  as?: 'div' | 'section' | 'li';
}) {
  const ref = useRef<HTMLElement>(null);
  const [state, setState] = useState<'idle' | 'hidden' | 'shown'>('idle');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!('IntersectionObserver' in window)) return;
    // Already on screen at load: leave it alone (no flash of hidden content).
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;

    setState('hidden');
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setState('shown');
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const Component = Tag as 'div';
  return (
    <Component
      ref={ref as React.RefObject<HTMLDivElement>}
      style={state === 'shown' && delay ? { transitionDelay: `${delay}ms` } : undefined}
      className={cn(
        state !== 'idle' &&
          'transition-[opacity,transform] duration-700 ease-out will-change-transform',
        state === 'hidden' && 'translate-y-5 opacity-0',
        className,
      )}
    >
      {children}
    </Component>
  );
}
