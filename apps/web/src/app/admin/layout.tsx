import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/**
 * Wraps every /admin page without changing how it looks. Rendering on request (never statically)
 * makes Next.js send `Cache-Control: private, no-store`, so no admin page is kept by a CDN, proxy
 * or the browser cache; admin pages are also never indexed. Admin data is loaded in the browser
 * with the admin's own token and is authorised by the API on every request.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
