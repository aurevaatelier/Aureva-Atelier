import type { ReactNode } from 'react';

/**
 * Sign-in / registration / recovery composition: the form, centred, on the ivory background.
 * (No photograph: the page stays quiet and focused.)
 */
export function AuthLayout({
  eyebrow,
  title,
  intro,
  children,
  footer,
}: {
  eyebrow: string;
  title: string;
  intro?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-[calc(100dvh-182px)] items-center justify-center px-5 py-12 sm:px-8 lg:py-16">
      <div className="w-full max-w-md">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-3 text-4xl uppercase tracking-[0.1em] sm:text-[2.6rem]">{title}</h1>
        <span aria-hidden className="bg-champagne-400 mt-5 block h-px w-12" />
        {intro && <p className="text-cocoa-400 mt-5 text-[15px] leading-relaxed">{intro}</p>}
        <div className="mt-8">{children}</div>
        {footer && <div className="text-cocoa-400 mt-8 text-center text-sm">{footer}</div>}
      </div>
    </div>
  );
}
