/**
 * Error monitoring (Sentry). Must be imported before anything else in main.ts so the SDK can
 * instrument modules as they load. Without SENTRY_DSN this is a no-op, so development and tests
 * never send anything.
 *
 * Privacy: no default PII (no IPs, no cookies), request bodies are dropped (they carry passwords,
 * addresses and phone numbers), and credential-like headers and query parameters are removed.
 */
import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { scrubUrl } from './common/redact';

const SENSITIVE_HEADERS = ['authorization', 'cookie', 'x-cart-token', 'x-api-key'];

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const req = event.request;
  if (req) {
    delete req.data;
    delete req.cookies;
    if (req.url) req.url = scrubUrl(req.url);
    if (typeof req.query_string === 'string')
      req.query_string = scrubUrl(`?${req.query_string}`).slice(1);
    if (req.headers) {
      for (const h of Object.keys(req.headers)) {
        if (SENSITIVE_HEADERS.includes(h.toLowerCase())) req.headers[h] = '[Filtered]';
      }
    }
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  for (const crumb of event.breadcrumbs ?? []) {
    const url = crumb.data?.url;
    if (typeof url === 'string') crumb.data!.url = scrubUrl(url);
  }
  return event;
}

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.APP_ENV || process.env.NODE_ENV,
    release: process.env.RENDER_GIT_COMMIT || process.env.SENTRY_RELEASE || undefined,
    // SDK v11 collects bodies, cookies and user info by default - switch all of it off. Bodies
    // carry passwords, addresses and phone numbers. beforeSend below is a second layer.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      httpHeaders: { request: { deny: SENSITIVE_HEADERS }, response: false },
      urlQueryParams: {
        deny: ['token', 'access_token', 'refresh_token', 'code', 'email', 'phone'],
      },
    },
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE) || 0,
    beforeSend: (event) => scrubEvent(event),
  });
}

export { Sentry };
