'use client';

import * as Sentry from '@sentry/nextjs';
import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Shown when a page fails to render (for example the API is unreachable). Keeps the site's header
 * and footer, offers a retry, and reports the error to monitoring. Next.js serves it with a 500
 * status, so search engines retry later instead of indexing the error.
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <section role="alert" className="container-luxe py-24 text-center">
      <p className="eyebrow">Aureva Atelier</p>
      <h1 className="mt-3 text-4xl sm:text-5xl">Something went wrong</h1>
      <p className="text-cocoa-400 mx-auto mt-4 max-w-md">
        This page could not be loaded just now. Please try again in a moment.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-4">
        <Button onClick={() => reset()}>Try again</Button>
        <Link href="/">
          <Button variant="secondary">Back to home</Button>
        </Link>
      </div>
      {error.digest && <p className="text-cocoa-300 mt-8 text-xs">Reference: {error.digest}</p>}
    </section>
  );
}
