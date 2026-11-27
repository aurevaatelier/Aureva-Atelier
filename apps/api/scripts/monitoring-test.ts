/**
 * Sends one clearly-labelled test error to Sentry and waits for delivery, to prove a DSN is wired
 * up end to end. No HTTP "throw an error" endpoint exists in the app on purpose (no debug
 * endpoints in production); run this from a shell that has SENTRY_DSN set:
 *
 *   SENTRY_DSN=<dsn> APP_ENV=production npm run monitoring:test -w @aureva/api
 *
 * Then look for "Aureva monitoring test" in Sentry -> Issues. Contains no customer data.
 */
import * as Sentry from '@sentry/node';

async function main(): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    console.error('SENTRY_DSN is not set - nothing to test.');
    process.exit(2);
  }
  Sentry.init({
    dsn,
    environment: process.env.APP_ENV || 'production',
    dataCollection: { userInfo: false, cookies: false, httpBodies: [] },
  });
  const id = Sentry.captureException(
    new Error(`Aureva monitoring test (${new Date().toISOString()}) - safe to resolve`),
    { tags: { monitoring_test: 'true' } },
  );
  const delivered = await Sentry.flush(10_000);
  console.log(delivered ? `Sent test event ${id}` : 'Timed out sending the test event');
  process.exit(delivered ? 0 : 1);
}

void main();
