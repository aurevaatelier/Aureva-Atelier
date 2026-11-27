/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

const nextConfig = {
  // Lets a second build (e.g. automated tests) use its own output folder without clobbering a running dev server.
  distDir: process.env.NEXT_DIST_DIR || '.next',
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
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    // Product images are stored on Cloudinary once uploaded (local copies are the fallback).
    remotePatterns: [{ protocol: 'https', hostname: 'res.cloudinary.com' }],
  },
};

export default nextConfig;
