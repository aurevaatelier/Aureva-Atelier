import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Points the app at the TEST database before anything loads, and refuses to run against anything
 * else: these tests truncate every table.
 */
function devDatabaseUrl(): string | undefined {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (base) return base;
  try {
    const env = readFileSync(join(__dirname, '..', '..', '..', '.env'), 'utf8');
    return /^DATABASE_URL=(.+)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
  } catch {
    return undefined;
  }
}

const raw = devDatabaseUrl();
if (!raw) throw new Error('Set TEST_DATABASE_URL (a database whose name ends in _test).');
const url = new URL(raw);
if (!process.env.TEST_DATABASE_URL && !url.pathname.endsWith('_test')) {
  url.pathname = `${url.pathname}_test`;
}
if (!url.pathname.endsWith('_test')) {
  throw new Error(
    `Refusing to run tests against "${url.pathname}": the database name must end in _test.`,
  );
}

process.env.DATABASE_URL = url.toString();
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-test-access-secret-0123';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-test-refresh-secret-012';
process.env.MAINTENANCE_INTERVAL_SECONDS = '0';
process.env.EMAIL_WORKER_INTERVAL_SECONDS = '0';
process.env.LOG_LEVEL = 'fatal';
process.env.THROTTLE_LIMIT = '100000';
process.env.CHECKOUT_THROTTLE_LIMIT = '100000';
process.env.RATE_LIMIT_OVERRIDE = '100000';
process.env.RETURN_WINDOW_DAYS = '7';
process.env.RESEND_API_KEY = '';
