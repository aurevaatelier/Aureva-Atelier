import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Same-origin API proxy that also tells the API who the visitor is, so rate limits apply to each
 * visitor rather than to this proxy. The API believes X-Client-IP only with the shared secret
 * (apps/api/src/common/http/client-ip.ts).
 */
export function middleware(req: NextRequest) {
  const target = process.env.API_PROXY_TARGET?.replace(/\/+$/, '');
  if (!target) return NextResponse.next();

  const headers = new Headers(req.headers);
  // Whatever the browser sent under these names is discarded.
  headers.delete('x-proxy-secret');
  headers.delete('x-client-ip');
  const secret = process.env.PROXY_SHARED_SECRET;
  // Netlify states the visitor's address in its edge context, which the browser cannot influence.
  const netlify = (globalThis as { Netlify?: { context?: { ip?: string } | null } }).Netlify;
  const visitor = netlify?.context?.ip ?? req.headers.get('x-nf-client-connection-ip');
  if (secret && visitor) {
    headers.set('x-proxy-secret', secret);
    headers.set('x-client-ip', visitor);
  }
  const url = new URL(`${req.nextUrl.pathname}${req.nextUrl.search}`, target);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = { matcher: '/api/v1/:path*' };
