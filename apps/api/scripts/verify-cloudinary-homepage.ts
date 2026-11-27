/// <reference lib="dom" />
/**
 * REAL Cloudinary verification for homepage media (not a mock). Uses the production storage class
 * and the CLOUDINARY_URL from .env, uploads into a throwaway folder, checks delivery, and deletes
 * everything it created.
 *
 *   npx ts-node scripts/verify-cloudinary-homepage.ts      (from apps/api)
 *
 * Checks: signed image upload, responsive f_auto delivery, signed direct video upload, tampered
 * signature rejected, non-video rejected by allowed_formats, eager renditions generated and smaller
 * than the original, poster frame served. Prints a JSON report.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
// The folder is read from the environment when used, so setting it below takes effect.
import {
  CloudinaryHomepageStorage,
  homepageFolder,
  videoDelivery,
  withTransform,
} from '../src/homepage/homepage-media.storage';

const env = readFileSync(join(__dirname, '..', '..', '..', '.env'), 'utf8');
process.env.CLOUDINARY_URL ??= /^CLOUDINARY_URL=(.+)$/m.exec(env)?.[1]?.trim();
process.env.HOMEPAGE_MEDIA_FOLDER = 'aureva-atelier/verify-homepage';

async function makeMedia() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { chromium } = require('@playwright/test') as typeof import('@playwright/test');
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 800, height: 1000 } });
  await page.setContent(
    '<body style="margin:0"><div style="width:800px;height:1000px;background:linear-gradient(160deg,#e7c9c0,#f8f1eb);font:56px Georgia;display:flex;align-items:center;justify-content:center">Verification card</div></body>',
  );
  const png = await page.screenshot();
  await page.setContent('<canvas id="c" width="720" height="1280"></canvas>');
  const clip = await page.evaluate(async () => {
    const c = document.getElementById('c') as HTMLCanvasElement;
    const g = c.getContext('2d')!;
    const type = MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')
      ? 'video/mp4;codecs=avc1'
      : 'video/webm;codecs=vp9';
    const rec = new MediaRecorder(c.captureStream(30), {
      mimeType: type,
      videoBitsPerSecond: 6_000_000,
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(250);
    const t0 = performance.now();
    await new Promise<void>((res) => {
      const f = () => {
        const t = (performance.now() - t0) / 1000;
        for (let i = 0; i < 40; i++) {
          g.fillStyle = `hsl(${(t * 60 + i * 9) % 360} 50% ${50 + (i % 5) * 8}%)`;
          g.fillRect((i * 97 + t * 200) % 720, (i * 53) % 1280, 160, 120);
        }
        if (t < 8) requestAnimationFrame(f);
        else res();
      };
      f();
    });
    rec.stop();
    await done;
    const u8 = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = '';
    for (const b of u8) s += String.fromCharCode(b);
    return { b64: btoa(s), type };
  });
  await browser.close();
  return { png, video: Buffer.from(clip.b64, 'base64'), videoType: clip.type };
}

async function head(url: string, accept?: string) {
  const r = await fetch(url, { headers: accept ? { Accept: accept } : {} });
  const body = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type'), bytes: body.length };
}

async function main() {
  const storage = new CloudinaryHomepageStorage();
  if (!storage.isConfigured()) throw new Error('CLOUDINARY_URL is not configured');
  const report: Record<string, unknown> = {
    folder: homepageFolder(),
    at: new Date().toISOString(),
  };
  const created: { id: string; type: 'image' | 'video' }[] = [];
  try {
    const { png, video, videoType } = await makeMedia();

    // 1. Image through the server-side uploader.
    const img = await storage.uploadImage(png);
    created.push({ id: img.publicId, type: 'image' });
    const avif = await head(
      withTransform(img.url, 'c_limit,f_auto,q_auto,w_640'),
      'image/avif,image/webp,*/*',
    );
    const legacy = await head(
      withTransform(img.url, 'c_limit,f_auto,q_auto,w_640'),
      'image/jpeg,*/*;q=0.1',
    );
    report.image = {
      publicId: img.publicId,
      original: { bytes: img.bytes, format: img.format, width: img.width, height: img.height },
      deliveryModernBrowser: avif,
      deliveryLegacyBrowser: legacy,
    };

    // 2. Signed direct video upload (as the admin's browser does it).
    const ticket = storage.createVideoTicket();
    const upload = async (
      fields: Record<string, string>,
      file: Buffer,
      name: string,
      type: string,
    ) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      fd.append('file', new Blob([new Uint8Array(file)], { type }), name);
      const r = await fetch(ticket.uploadUrl, { method: 'POST', body: fd });
      return {
        status: r.status,
        body: (await r.json()) as { error?: { message: string }; public_id?: string },
      };
    };
    const tampered = await upload(
      { ...ticket.fields, public_id: `${homepageFolder()}/videos/attacker-chosen-id` },
      video,
      'clip',
      videoType,
    );
    const wrongType = await upload(
      storage.createVideoTicket().fields,
      png,
      'card.png',
      'image/png',
    );
    const ok = await upload(ticket.fields, video, 'clip', videoType);
    if (ok.body.public_id) created.push({ id: ok.body.public_id, type: 'video' });
    report.signedVideoUpload = {
      tamperedSignature: { status: tampered.status, error: tampered.body.error?.message },
      imageSentAsVideo: { status: wrongType.status, error: wrongType.body.error?.message },
      genuine: {
        status: ok.status,
        publicId: ok.body.public_id,
        matchesTicket: ok.body.public_id === ticket.publicId,
      },
    };

    // 3. Server-side inspection + background renditions.
    let info = await storage.inspectVideo(ticket.publicId);
    const t0 = Date.now();
    while (info && !info.renditionsReady && !info.renditionsFailed && Date.now() - t0 < 180_000) {
      await new Promise((r) => setTimeout(r, 4000));
      info = await storage.inspectVideo(ticket.publicId);
    }
    if (!info) throw new Error('uploaded video not found');
    const d = videoDelivery(info.url);
    const [desk, mob, poster] = await Promise.all([
      head(d.desktopSrc),
      head(d.mobileSrc),
      head(withTransform(d.posterSrc, 'c_limit,f_auto,q_auto,w_960'), 'image/avif,image/webp,*/*'),
    ]);
    report.video = {
      original: {
        format: info.format,
        bytes: info.bytes,
        width: info.width,
        height: info.height,
        durationSec: info.durationSec,
      },
      renditionsReady: info.renditionsReady,
      processingSeconds: Math.round((Date.now() - t0) / 1000),
      desktopRendition: { url: d.desktopSrc, ...desk },
      mobileRendition: { url: d.mobileSrc, ...mob },
      poster,
    };
  } finally {
    const m = /^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/.exec(process.env.CLOUDINARY_URL!)!;
    cloudinary.config({ api_key: m[1], api_secret: m[2], cloud_name: m[3], secure: true });
    const cleaned: string[] = [];
    for (const type of ['image', 'video'] as const) {
      const r = await cloudinary.api
        .delete_resources_by_prefix(`${homepageFolder()}/`, { resource_type: type })
        .catch(() => null);
      if (r) cleaned.push(...Object.keys((r as { deleted: object }).deleted));
    }
    report.cleanup = { deleted: cleaned, expected: created.map((c) => c.id) };
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
