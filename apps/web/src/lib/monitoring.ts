import type { ErrorEvent } from '@sentry/nextjs';

/**
 * Shared Sentry settings for the browser, the Node server and the edge runtime. The DSN is a
 * public, write-only key by design, so NEXT_PUBLIC_SENTRY_DSN is safe in the browser bundle; the
 * auth token used to upload source maps (SENTRY_AUTH_TOKEN) is build-only and never NEXT_PUBLIC.
 *
 * Privacy: no session replay (it would record what customers type), no request bodies, cookies or
 * user info, and access tokens / personal data removed from URLs (guest order links, reset links).
 */
const SENSITIVE_PARAMS = /^(token|access_?token|refresh_?token|password|code|email|phone)$/i;

export function scrubUrl(url: string): string {
  const q = url.indexOf('?');
  if (q === -1) return url;
  const params = url
    .slice(q + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      return eq !== -1 && SENSITIVE_PARAMS.test(pair.slice(0, eq))
        ? `${pair.slice(0, eq)}=[Filtered]`
        : pair;
    });
  return `${url.slice(0, q)}?${params.join('&')}`;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    if (event.request.url) event.request.url = scrubUrl(event.request.url);
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = scrubUrl(`?${event.request.query_string}`).slice(1);
    }
    if (event.request.headers) {
      for (const h of Object.keys(event.request.headers)) {
        if (/^(authorization|cookie|x-cart-token)$/i.test(h))
          event.request.headers[h] = '[Filtered]';
      }
    }
  }
  delete event.user;
  for (const crumb of event.breadcrumbs ?? []) {
    for (const key of ['url', 'from', 'to'] as const) {
      const v = crumb.data?.[key];
      if (typeof v === 'string') crumb.data![key] = scrubUrl(v);
    }
  }
  return event;
}

export function sentryOptions(dsn: string | undefined) {
  return {
    dsn,
    enabled: !!dsn,
    environment: process.env.NEXT_PUBLIC_APP_ENV || process.env.NODE_ENV,
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE) || 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      httpHeaders: {
        request: { deny: ['authorization', 'cookie', 'x-cart-token'] },
        response: false,
      },
      urlQueryParams: {
        deny: ['token', 'access_token', 'refresh_token', 'code', 'email', 'phone'],
      },
    },
    beforeSend: (event: ErrorEvent) => scrubEvent(event),
  };
}
