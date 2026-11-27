'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

/** Last resort when the root layout itself fails: plain markup, no app components or fonts. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en-IN">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#F8F1EB',
          color: '#684E38',
          fontFamily: 'Georgia, serif',
          textAlign: 'center',
          padding: 24,
        }}
      >
        <div>
          <h1 style={{ fontWeight: 400 }}>Aureva Atelier</h1>
          <p>Something went wrong. Please refresh the page in a moment.</p>
          {error.digest && <p style={{ fontSize: 12, opacity: 0.7 }}>Reference: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
