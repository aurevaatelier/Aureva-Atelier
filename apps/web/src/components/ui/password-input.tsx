'use client';

import { forwardRef, useId, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { passwordStrength } from '@aureva/shared';
import { cn } from '@/lib/cn';

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  error?: string;
  hint?: string;
  /** Show the advisory strength meter (registration / reset). */
  meter?: boolean;
}

const BAR = ['bg-cocoa-100', 'bg-danger', 'bg-champagne-300', 'bg-champagne-500', 'bg-success'];

/** Password field with a show/hide toggle and an optional strength meter. */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput({ label, error, hint, meter, className, id, value, ...props }, ref) {
    const auto = useId();
    const inputId = id ?? auto;
    const [shown, setShown] = useState(false);
    const strength = passwordStrength(typeof value === 'string' ? value : '');
    const describedBy = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

    return (
      <div className="w-full">
        <label
          htmlFor={inputId}
          className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
        >
          {label}
        </label>
        <div className="relative">
          <input
            ref={ref}
            id={inputId}
            type={shown ? 'text' : 'password'}
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(
              'border-cocoa-100 bg-ivory-50 text-cocoa-600 placeholder:text-cocoa-200 h-12 w-full border pl-4 pr-16 text-sm',
              'focus:border-champagne-400 focus:ring-champagne-400 transition-colors focus:outline-none focus:ring-1',
              error && 'border-danger focus:border-danger focus:ring-danger',
              className,
            )}
            {...props}
          />
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={shown}
            className="tracking-luxe text-cocoa-400 hover:text-cocoa-600 absolute inset-y-0 right-0 px-4 text-[10px] font-medium uppercase transition-colors"
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
        {meter && strength.score > 0 && (
          <div className="mt-2" aria-live="polite">
            <div className="flex gap-1" aria-hidden>
              {[1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1 flex-1 transition-colors',
                    i <= strength.score ? BAR[strength.score] : 'bg-cocoa-100',
                  )}
                />
              ))}
            </div>
            <p className="text-cocoa-400 mt-1 text-xs">Password strength: {strength.label}</p>
          </div>
        )}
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
  },
);
