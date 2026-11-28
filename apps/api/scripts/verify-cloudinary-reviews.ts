/// <reference lib="dom" />
/**
 * REAL Cloudinary verification for customer review photos (not a mock). Uses the production
 * storage class and metadata stripping with CLOUDINARY_URL from .env, in a throwaway folder that
 * is deleted at the end.
 *
 *   npx ts-node scripts/verify-cloudinary-reviews.ts      (from apps/api)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { v2 as cloudinary } from 'cloudinary';
import { hasLocationMetadata, stripImageMetadata } from '../src/reviews/image-metadata';
import { CloudinaryReviewPhotoStorage, reviewFolder } from '../src/reviews/review-photo.storage';

const env = readFileSync(join(__dirname, '..', '..', '..', '.env'), 'utf8');
process.env.CLOUDINARY_URL ??= /^CLOUDINARY_URL=(.+)$/m.exec(env)?.[1]?.trim();
process.env.REVIEW_MEDIA_FOLDER = 'aureva/verify-reviews';

/** A real JPEG with an EXIF block containing a GPS pointer and a secret marker, injected after SOI. */
async function jpegWithGps(): Promise<Buffer> {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await page.setContent(
    '<body style="margin:0"><div style="width:900px;height:1200px;background:linear-gradient(160deg,#d9c0e7,#f8f1eb);font:60px Georgia;display:flex;align-items:center;justify-content:center">Review photo test</div></body>',
  );
  const jpg = await page.screenshot({ type: 'jpeg', quality: 90 });
  await browser.close();
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x8825, 10);
  tiff.writeUInt16BE(4, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt32BE(26, 18);
  tiff.writeUInt32BE(0, 22);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('GPS-SECRET-26.8467N')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 0]), payload]);
  app1.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
}

const get = async (url: string) => {
  const r = await fetch(url, { headers: { Accept: 'image/avif,image/webp,*/*' } });
  const b = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type'), bytes: b.length, body: b };
};

async function main() {
  const storage = new CloudinaryReviewPhotoStorage();
  if (!storage.isConfigured()) throw new Error('CLOUDINARY_URL is not configured');
  const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(process.env.CLOUDINARY_URL!)!;
  cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });
  const report: Record<string, unknown> = { folder: reviewFolder(), at: new Date().toISOString() };
  try {
    const original = await jpegWithGps();
    const clean = stripImageMetadata(original, 'jpeg');
    report.beforeUpload = {
      originalHasGps: hasLocationMetadata(original),
      afterServerStripHasGps: hasLocationMetadata(clean),
      secretRemoved: !clean.includes(Buffer.from('GPS-SECRET')),
    };
    const stored = await storage.upload(clean);
    const urls = storage.urls(stored.publicId);
    const thumb = await get(urls.thumbUrl);
    const large = await get(urls.largeUrl);
    // Unsigned / public addresses for the same asset must not work.
    const publicGuess = await get(`https://res.cloudinary.com/${m[3]}/image/upload/${stored.publicId}.jpg`);
    const privateUnsigned = await get(`https://res.cloudinary.com/${m[3]}/image/private/${stored.publicId}.jpg`);
    // The stored original (downloadable only with an API-signed link) must carry no location data.
    const originalUrl = cloudinary.utils.private_download_url(stored.publicId, 'jpg', { type: 'private' });
    const storedOriginal = await get(originalUrl);
    report.upload = {
      stored: { ...stored, publicId: '(random)' },
      signedThumb: { status: thumb.status, type: thumb.type, bytes: thumb.bytes },
      signedLarge: { status: large.status, type: large.type, bytes: large.bytes },
      unsignedPublicUrl: publicGuess.status,
      unsignedPrivateUrl: privateUnsigned.status,
      storedOriginal: {
        status: storedOriginal.status,
        bytes: storedOriginal.bytes,
        hasGpsOrExif: hasLocationMetadata(storedOriginal.body) || storedOriginal.body.includes(Buffer.from('Exif\0\0')),
        secretPresent: storedOriginal.body.includes(Buffer.from('GPS-SECRET')),
      },
    };
    // Retiring a photo (review hidden) must kill every link handed out before.
    const next = await storage.retire(stored.publicId);
    const oldAfter = await get(`${urls.mediumUrl}`);
    const newUrls = storage.urls(next);
    const newAfter = await get(newUrls.mediumUrl);
    report.retire = { oldMediumUrlStatus: oldAfter.status, newMediumUrlStatus: newAfter.status };
    await storage.destroy(next);
    const afterDestroy = await get(newUrls.thumbUrl);
    report.destroy = { thumbStatusAfterDestroy: afterDestroy.status };
  } finally {
    const r = await cloudinary.api
      .delete_resources_by_prefix(`${reviewFolder()}/`, { type: 'private', resource_type: 'image' })
      .catch(() => null);
    report.cleanup = { leftoverDeleted: r ? Object.keys((r as { deleted: object }).deleted).length : 'n/a' };
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
