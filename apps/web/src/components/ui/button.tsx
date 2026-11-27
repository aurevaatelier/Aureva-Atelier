import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'gold';
type Size = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

const variants: Record<Variant, string> = {
  primary: 'bg-cocoa-500 text-ivory-50 hover:bg-cocoa-600 active:bg-cocoa-700',
  secondary:
    'border border-cocoa-500 text-cocoa-500 hover:bg-cocoa-500 hover:text-ivory-50 active:bg-cocoa-600',
  gold: 'bg-champagne-400 text-cocoa-800 hover:bg-champagne-300 active:bg-champagne-500',
  ghost: 'text-cocoa-500 hover:bg-ivory-300 active:bg-ivory-400',
};

const sizes: Record<Size, string> = {
  sm: 'h-9 px-4 text-[11px]',
  md: 'h-11 px-7 text-xs',
  lg: 'h-14 px-10 text-xs',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, className, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'tracking-luxe inline-flex items-center justify-center gap-2 font-medium uppercase transition-colors duration-200',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && (
        <span
          aria-hidden
          className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
});
