import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests drive the real storefront and admin in a browser against a real API and a
 * throwaway database (aureva_e2e). Nothing here touches your development data or your running dev
 * servers: the API runs on :4100, the web app on :3100 with its own build folder.
 *
 *   npm run test:e2e
 *
 * Set E2E_BROWSER_CHANNEL=chromium to use Playwright's bundled browser (after `npx playwright
 * install chromium`); by default the installed Google Chrome is used.
 */
function e2eDatabaseUrl(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL;
  const env = readFileSync(join(__dirname, '.env'), 'utf8');
  const raw = /^DATABASE_URL=(.+)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
  if (!raw) throw new Error('DATABASE_URL not found in .env');
  const url = new URL(raw);
  url.pathname = '/aureva_e2e';
  return url.toString();
}

export const E2E_DB = e2eDatabaseUrl();
process.env.E2E_DATABASE_URL = E2E_DB;

export const E2E_MEDIA_FOLDER = 'aureva-atelier/e2e-homepage';
export const E2E_REVIEW_FOLDER = 'aureva/e2e-reviews';
const API = 'http://localhost:4100';
const WEB = 'http://localhost:3100';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  // Deletes the test uploads from Cloudinary (only the e2e folder below).
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // A stray test.only must never pass CI silently.
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: WEB,
    channel: process.env.E2E_BROWSER_CHANNEL === 'chromium' ? undefined : 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'npx ts-node src/main.ts',
      cwd: 'apps/api',
      url: `${API}/api/v1/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'development',
        DATABASE_URL: E2E_DB,
        API_PORT: '4100',
        CORS_ORIGINS: WEB,
        // A CORS_ORIGIN in the local .env would otherwise conflict with the line above.
        CORS_ORIGIN: WEB,
        JWT_ACCESS_SECRET: 'e2e-access-secret-e2e-access-secret-0123456',
        JWT_REFRESH_SECRET: 'e2e-refresh-secret-e2e-refresh-secret-01234',
        MAINTENANCE_INTERVAL_SECONDS: '0',
        EMAIL_WORKER_INTERVAL_SECONDS: '0',
        THROTTLE_LIMIT: '100000',
        RATE_LIMIT_OVERRIDE: '100000',
        CHECKOUT_THROTTLE_LIMIT: '100000',
        LOG_LEVEL: 'warn',
        APP_URL: WEB,
        // Homepage media uploaded by tests goes to its own folder, removed by global-teardown.
        HOMEPAGE_MEDIA_FOLDER: E2E_MEDIA_FOLDER,
        REVIEW_MEDIA_FOLDER: E2E_REVIEW_FOLDER,
      },
    },
    {
      // The database is reset for every run, so the storefront's data cache must start empty too.
      command:
        "node -e \"require('fs').rmSync('.next-e2e/cache/fetch-cache',{recursive:true,force:true})\" && npx next dev -p 3100",
      cwd: 'apps/web',
      url: WEB,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        NEXT_DIST_DIR: '.next-e2e',
        NEXT_PUBLIC_API_URL: `${API}/api/v1`,
        // Override apps/web/.env.local so neither side can reach a dev API on :4000.
        NEXT_PUBLIC_LOCAL_API_URL: `${API}/api/v1`,
        API_SERVER_URL: `${API}/api/v1`,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
