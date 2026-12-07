import { withSentryConfig } from '@sentry/nextjs/config';

/**
 * Search-engine indexing is OFF unless SITE_INDEXING=allow (set it only on the production
 * deployment, at launch). Staging, previews and the pre-launch site all send `noindex`.
 */
const indexingAllowed = process.env.SITE_INDEXING === 'allow';
// Keep dev and production output separate so a build cannot invalidate chunks used by `next dev`.
const defaultDistDir =
  process.env.NODE_ENV === 'production' ? '.next-production' : '.next-development';

/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  ...(indexingAllowed ? [] : [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]),
];

const nextConfig = {
  // E2E overrides this with .next-e2e; dev and production use separate defaults above.
  distDir: process.env.NEXT_DIST_DIR || defaultDistDir,
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace package ships compiled CJS; no transpile needed, but keep zod single-instance.
  // Nav aliases: every product is a kurti, and chikankari is the craft of the main category.
  async redirects() {
    return [
      { source: '/kurtis', destination: '/shop', permanent: false },
      { source: '/chikankari', destination: '/chikankari-kurtis', permanent: false },
    ];
  },
  // Same-origin API (recommended for the admin area): set API_PROXY_TARGET to the API origin on
  // Render and NEXT_PUBLIC_API_URL=/api/v1. Browser calls then stay on the storefront domain, so the
  // admin refresh cookie is first-party (SameSite=Strict) and CORS is not involved.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET?.replace(/\/+$/, '');
    return target ? [{ source: '/api/v1/:path*', destination: `${target}/api/v1/:path*` }] : [];
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The admin homepage editor shows its draft preview in a same-origin frame. Later rules win
      // for the same header, so only this path relaxes DENY to SAMEORIGIN.
      {
        source: '/admin/preview/homepage',
        headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }],
      },
    ];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    // Product images are stored on Cloudinary once uploaded (local copies are the fallback).
    remotePatterns: [{ protocol: 'https', hostname: 'res.cloudinary.com' }],
  },
};

/*
 * Error monitoring. Without SENTRY_AUTH_TOKEN nothing is uploaded and the build needs no network
 * access. With it (set only in the hosting provider's build environment), source maps are uploaded
 * to Sentry and then deleted, so they are never served publicly.
 */
const hasSentryToken = !!process.env.SENTRY_AUTH_TOKEN;
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: hasSentryToken,
  sourcemaps: { disable: !hasSentryToken, deleteSourcemapsAfterUpload: true },
  // Errors only: tracing, session replay and debug logging are compiled out of the browser bundle.
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
});
