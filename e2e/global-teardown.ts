import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
const { v2: cloudinary } = apiRequire('cloudinary') as typeof import('cloudinary');

/** Must match E2E_MEDIA_FOLDER in playwright.config.ts. Never a real homepage folder. */
const PREFIX = 'aureva-atelier/e2e-homepage/';
/** Must match E2E_REVIEW_FOLDER in playwright.config.ts. */
const REVIEW_PREFIX = 'aureva/e2e-reviews/';

/** Removes every file the browser tests uploaded to Cloudinary (and nothing else). */
export default async function globalTeardown(): Promise<void> {
  let url = process.env.CLOUDINARY_URL;
  if (!url) {
    try {
      url = /^CLOUDINARY_URL=(.+)$/m
        .exec(readFileSync(join(__dirname, '..', '.env'), 'utf8'))?.[1]
        ?.trim();
    } catch {
      /* no .env */
    }
  }
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(url ?? '');
  if (!m) return;
  cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });
  for (const resource_type of ['image', 'video'] as const) {
    const res = (await cloudinary.api
      .delete_resources_by_prefix(PREFIX, { resource_type })
      .catch((e: unknown) => ({ error: e }))) as {
      deleted?: Record<string, string>;
      error?: unknown;
    };
    const n = res.deleted ? Object.keys(res.deleted).length : 0;
    console.log(
      `[e2e teardown] Cloudinary ${resource_type}s deleted under ${PREFIX}: ${n}${res.error ? ' (error)' : ''}`,
    );
  }
  // Customer review photos are stored privately.
  const reviews = (await cloudinary.api
    .delete_resources_by_prefix(REVIEW_PREFIX, { resource_type: 'image', type: 'private' })
    .catch((e: unknown) => ({ error: e }))) as {
    deleted?: Record<string, string>;
    error?: unknown;
  };
  console.log(
    `[e2e teardown] Cloudinary review photos deleted under ${REVIEW_PREFIX}: ${reviews.deleted ? Object.keys(reviews.deleted).length : 0}${reviews.error ? ' (error)' : ''}`,
  );
}
