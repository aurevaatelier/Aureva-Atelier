import { forwardRef, useId } from 'react';
import type { InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, className, id, ...props },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
        >
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          'border-cocoa-100 bg-ivory-50 text-cocoa-600 placeholder:text-cocoa-200 h-12 w-full border px-4 text-sm',
          'focus:border-champagne-400 focus:ring-champagne-400 transition-colors focus:outline-none focus:ring-1',
          'disabled:bg-ivory-300 disabled:cursor-not-allowed disabled:opacity-60',
          error && 'border-danger focus:border-danger focus:ring-danger',
          className,
        )}
        {...props}
      />
      {error ? (
        <p id={`${inputId}-error`} role="alert" className="text-danger mt-1.5 text-xs">
          {error}
        </p>
      ) : hint ? (
        <p id={`${inputId}-hint`} className="text-cocoa-300 mt-1.5 text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
