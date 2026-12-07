import type { ReactNode } from 'react';
import { ApiRequestError } from '@/lib/api';

/** Shared frame for the admin sign-in family of pages (login, 2FA, reset, invitation). */
export function AuthShell({ title, lead, children }: { title: string; lead?: string; children?: ReactNode }) {
  return (
    <section className="container-luxe max-w-md py-16 sm:py-20">
      <p className="tracking-luxe text-cocoa-400 text-center text-[11px] uppercase">Aureva Atelier</p>
      <p className="eyebrow mt-6">Admin</p>
      <h1 className="mt-3 text-4xl">{title}</h1>
      {lead && <p className="text-cocoa-400 mt-3 text-sm leading-relaxed">{lead}</p>}
      <div className="mt-8">{children}</div>
    </section>
  );
}

/**
 * Turns a failed request into a message an administrator can act on. It never echoes backend
 * internals, and the wording does not reveal whether an e-mail address belongs to an administrator.
 */
export function errorText(e: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (e instanceof ApiRequestError) {
    if (e.status === 429) return 'Too many attempts. Please wait a few minutes and try again.';
    if (e.status >= 500) return 'The server had a problem. Please try again in a moment. If it keeps happening, contact the site owner.';
    if (e.status === 404) return 'The admin service was not found. Check that the API is running and the API address is correct.';
    if (e.status === 401 || e.status === 403 || e.status === 400 || e.status === 410) return e.message || fallback;
    return fallback;
  }
  // fetch() rejects with a TypeError when the API is down, blocked by CORS or the network is offline.
  if (e instanceof TypeError) return 'Cannot reach the server. Check your connection and that the API is running, then try again.';
  return e instanceof Error && e.message ? e.message : fallback;
}
