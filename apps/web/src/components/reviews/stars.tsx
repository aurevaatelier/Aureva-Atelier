'use client';

import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';

const PATH =
  'M10 1.6l2.47 5.2 5.68.68-4.2 3.9 1.1 5.62L10 14.2l-5.05 2.8 1.1-5.62-4.2-3.9 5.68-.68z';

function Star({ fill, size }: { fill: number; size: number }) {
  // fill: 0..1 (partial stars for averages)
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id={id}>
          <stop offset={`${fill * 100}%`} stopColor="currentColor" />
          <stop offset={`${fill * 100}%`} stopColor="currentColor" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <path d={PATH} fill={`url(#${id})`} />
    </svg>
  );
}

/** Read-only stars in muted gold. The label always states the real value. */
export function Stars({
  value,
  size = 14,
  className,
  label,
}: {
  value: number;
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <span
      {...(label === ''
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': label ?? `${value} out of 5 stars` })}
      className={cn('text-champagne-500 inline-flex items-center gap-0.5', className)}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} fill={Math.max(0, Math.min(1, value - (n - 1)))} size={size} />
      ))}
    </span>
  );
}

const WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

/**
 * Star picker built as a radio group: Tab focuses it, arrow keys change the rating, and each star
 * is announced as "4 stars, Very good". Works with mouse, touch and keyboard.
 */
export function StarInput({
  value,
  onChange,
  invalid,
  describedBy,
}: {
  value: number;
  onChange: (n: number) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const name = useId();

  function onKey(e: KeyboardEvent) {
    if (['ArrowRight', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      onChange(Math.min(5, (value || 0) + 1));
    } else if (['ArrowLeft', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      onChange(Math.max(1, (value || 2) - 1));
    }
  }

  return (
    <div className="flex items-center gap-4">
      <div
        role="radiogroup"
        aria-label="Your rating"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onKeyDown={onKey}
        onMouseLeave={() => setHover(0)}
        className="flex items-center gap-1"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            name={name}
            aria-checked={value === n}
            aria-label={`${n} star${n > 1 ? 's' : ''}, ${WORDS[n]}`}
            tabIndex={value ? (value === n ? 0 : -1) : n === 1 ? 0 : -1}
            onClick={() => onChange(n)}
            onMouseEnter={() => setHover(n)}
            className={cn(
              'focus-visible:outline-champagne-500 p-0.5 transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2',
              n <= shown ? 'text-champagne-500' : 'text-cocoa-200',
            )}
          >
            <svg width={30} height={30} viewBox="0 0 20 20" aria-hidden>
              <path d={PATH} fill="currentColor" />
            </svg>
          </button>
        ))}
      </div>
      <span className="text-cocoa-400 min-w-[5.5rem] text-sm" aria-hidden>
        {WORDS[shown]}
      </span>
    </div>
  );
}

/** "★★★★½ 4.6 (12)" - rendered only for real published ratings. */
export function RatingInline({
  rating,
  size = 12,
  className,
}: {
  rating: { average: number; count: number };
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn('text-cocoa-400 inline-flex items-center gap-1.5 text-xs', className)}
      aria-label={`Rated ${rating.average} out of 5 from ${rating.count} review${rating.count === 1 ? '' : 's'}`}
    >
      <Stars value={rating.average} size={size} label="" />
      <span aria-hidden>
        {rating.average.toFixed(1)} ({rating.count})
      </span>
    </span>
  );
}
