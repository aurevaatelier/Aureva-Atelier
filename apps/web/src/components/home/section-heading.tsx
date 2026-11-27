import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Eyebrow + serif title + a single hairline, used by the homepage sections. */
export function SectionHeading({
  eyebrow,
  title,
  description,
  align = 'center',
  tone = 'light',
  className,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: string;
  align?: 'center' | 'left';
  tone?: 'light' | 'dark';
  className?: string;
}) {
  return (
    <div className={cn(align === 'center' ? 'text-center' : 'text-left', className)}>
      <p className={cn('eyebrow', tone === 'dark' && '!text-champagne-300')}>{eyebrow}</p>
      <h2
        className={cn(
          'mt-3 text-3xl uppercase leading-[1.15] tracking-[0.14em] sm:text-4xl',
          tone === 'dark' && '!text-ivory-50',
        )}
      >
        {title}
      </h2>
      <span
        aria-hidden
        className={cn('bg-champagne-400 mt-5 block h-px w-12', align === 'center' && 'mx-auto')}
      />
      {description && (
        <p
          className={cn(
            'mt-5 max-w-xl text-[15px] leading-relaxed',
            align === 'center' && 'mx-auto',
            tone === 'dark' ? 'text-ivory-300/80' : 'text-cocoa-400',
          )}
        >
          {description}
        </p>
      )}
    </div>
  );
}
