import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { ADMIN } from './global-setup';

/*
 * Homepage Management, end to end, against the real API and web app.
 *
 * Uploads here are REAL Cloudinary uploads (into the separate aureva-atelier/e2e-homepage folder,
 * deleted again by global-teardown). Without CLOUDINARY_URL the upload tests are skipped - they are
 * never silently mocked. The API's validation rules are covered with a mocked media host in
 * apps/api/test/homepage.spec.ts.
 */

const cloudinaryConfigured = (() => {
  if (process.env.CLOUDINARY_URL) return true;
  try {
    return /^CLOUDINARY_URL=cloudinary:\/\/.+/m.test(
      readFileSync(join(__dirname, '..', '.env'), 'utf8'),
    );
  } catch {
    return false;
  }
})();

test.describe.configure({ mode: 'serial' });

/** A real PNG rendered by the browser (a labelled test card, never a product photograph). */
async function makeImage(browser: Browser, label: string, color: string): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
  await page.setContent(
    `<body style="margin:0"><div style="width:600px;height:800px;background:linear-gradient(160deg,${color},#f8f1eb);display:flex;align-items:center;justify-content:center;font:48px Georgia,serif;color:#3b2a20">${label}</div></body>`,
  );
  const buf = await page.screenshot();
  await page.close();
  return buf;
}

/** A real ~6 second video recorded in the browser from an animated canvas. */
async function makeVideo(
  browser: Browser,
): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const page = await browser.newPage();
  await page.setContent('<canvas id="c" width="640" height="360"></canvas>');
  const out = await page.evaluate(async () => {
    const c = document.getElementById('c') as HTMLCanvasElement;
    const g = c.getContext('2d')!;
    const type = MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')
      ? 'video/mp4;codecs=avc1'
      : 'video/webm;codecs=vp9';
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: type });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(250);
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const frame = () => {
        const t = (performance.now() - t0) / 1000;
        g.fillStyle = `hsl(${(t * 40) % 360} 45% 75%)`;
        g.fillRect(0, 0, 640, 360);
        g.fillStyle = '#3b2a20';
        g.font = '40px Georgia';
        g.fillText(`E2E test clip ${t.toFixed(1)}s`, 150, 190);
        if (t < 6) requestAnimationFrame(frame);
        else resolve();
      };
      frame();
    });
    rec.stop();
    await done;
    const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let bin = '';
    for (const b of buf) bin += String.fromCharCode(b);
    return { b64: btoa(bin), type };
  });
  await page.close();
  const mp4 = out.type.startsWith('video/mp4');
  return {
    buffer: Buffer.from(out.b64, 'base64'),
    mimeType: mp4 ? 'video/mp4' : 'video/webm',
    name: mp4 ? 'e2e-clip.mp4' : 'e2e-clip.webm',
  };
}

async function openManager(page: Page) {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Homepage Management/ }).click();
  await expect(page.getByRole('heading', { name: 'Homepage Management' })).toBeVisible();
}

const panel = (page: Page, name: string | RegExp) =>
  page.getByRole('navigation', { name: 'Homepage management' }).getByRole('button', { name });

async function saveDraft(page: Page) {
  await page.getByRole('button', { name: 'Save draft' }).first().click();
  await expect(page.getByText(/Draft saved/).first()).toBeVisible();
}

async function publish(page: Page) {
  await panel(page, /Preview & publish/).click();
  await page.getByRole('button', { name: 'Publish changes' }).click();
  await expect(page.getByText(/Published — the homepage is live/).first()).toBeVisible({
    timeout: 30_000,
  });
}

const heroHeading = (page: Page) => page.locator('#hero-title');

/** Cloudinary public id of a library item, looked up through the admin API by file name. */
async function publicIdOf(page: Page, fileName: string): Promise<string> {
  const token = await page.evaluate(() => sessionStorage.getItem('aureva:admin-token'));
  const res = await page.request.get('http://localhost:4100/api/v1/admin/homepage/media', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const item = ((await res.json()).items as { fileName: string; publicId: string }[]).find(
    (m) => m.fileName === fileName,
  );
  expect(item, `${fileName} in the media library`).toBeTruthy();
  return item!.publicId;
}

/** Waits until an upload has FINISHED and is attached to the slot (not just in progress). */
const attached = (scope: Locator, fileName: string, kind: 'image' | 'video') =>
  expect(scope.getByText(`${fileName} · ${kind}`, { exact: false })).toBeVisible({
    timeout: 240_000,
  });

test('the published homepage keeps the original design and checkout-backed announcements', async ({
  page,
}) => {
  await page.goto('/');
  await expect(heroHeading(page)).toHaveText('Elegance woven in every detail');
  await expect(page.getByRole('link', { name: 'Shop the collection' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Discover our story/ }).first()).toBeVisible();
  // The free-shipping amount comes from the seeded shipping method (Rs 3,000), not hardcoded copy.
  await expect(
    page
      .getByRole('region', { name: 'Announcements' })
      .getByText('Complimentary shipping across India on orders above ₹3,000')
      .first(),
  ).toBeVisible();
});

test('admin uploads and replaces a hero image; the draft stays hidden until published', async ({
  page,
  browser,
}) => {
  test.skip(
    !cloudinaryConfigured,
    'Needs CLOUDINARY_URL: real uploads are not mocked in browser tests',
  );
  test.setTimeout(180_000);
  await openManager(page);

  const slot = page.getByTestId('hero-slot-1');
  await slot.getByLabel('Uploaded media').check();
  await slot.getByTestId('upload-input-upload-image').setInputFiles({
    name: 'hero-first.png',
    mimeType: 'image/png',
    buffer: await makeImage(browser, 'E2E hero A', '#e7c9c0'),
  });
  await attached(slot, 'hero-first.png', 'image');

  // Replace it with another upload.
  await slot.getByTestId('upload-input-replace-with-image').setInputFiles({
    name: 'hero-second.png',
    mimeType: 'image/png',
    buffer: await makeImage(browser, 'E2E hero B', '#c9d9c0'),
  });
  await attached(slot, 'hero-second.png', 'image');
  const second = await publicIdOf(page, 'hero-second.png');
  await slot.getByLabel('Alternative text').first().fill('E2E test card B');

  await page.getByLabel('Main heading').fill('A festive edit');
  await saveDraft(page);

  // Customers still see the live homepage.
  const customer = await browser.newPage();
  await customer.goto('/');
  await expect(heroHeading(customer)).toHaveText('Elegance woven in every detail');

  // Preview (desktop and mobile) shows the draft.
  await panel(page, /Preview & publish/).click();
  const frame = page.frameLocator('[data-testid="preview-frame"]');
  await expect(frame.getByTestId('draft-banner')).toBeVisible({ timeout: 60_000 });
  await expect(frame.locator('#hero-title')).toHaveText('A festive edit every detail');
  await expect(frame.getByAltText('E2E test card B')).toBeVisible();
  expect(await frame.getByAltText('E2E test card B').getAttribute('src')).toContain(second);
  await page.getByRole('button', { name: 'Preview Mobile' }).click();
  await expect(page.getByTestId('preview-frame')).toHaveAttribute('width', '390');
  await expect(frame.locator('#hero-title')).toHaveText('A festive edit every detail');
  await page.screenshot({ path: 'test-results/homepage-admin-preview.png', fullPage: true });

  // An anonymous visitor cannot read the draft.
  const res = await customer.request.get('http://localhost:4100/api/v1/admin/homepage/preview');
  expect(res.status()).toBe(401);

  await publish(page);
  await customer.reload();
  await expect(heroHeading(customer)).toHaveText('A festive edit every detail');
  const img = customer.getByAltText('E2E test card B');
  await expect(img).toBeVisible();
  // Delivered by Cloudinary with responsive, format-automatic transformations.
  expect(await img.getAttribute('src')).toMatch(
    /res\.cloudinary\.com\/.+\/upload\/c_limit,f_auto,q_auto,w_\d+\/.+e2e-homepage\/images\//,
  );
  // ...and it is the REPLACEMENT image, not the first upload.
  expect(await img.getAttribute('src')).toContain(second);
  await customer.close();
});

test('admin uploads a hero video; it plays muted inline, pauses on request, and phones get mobile media', async ({
  page,
  browser,
}) => {
  test.skip(
    !cloudinaryConfigured,
    'Needs CLOUDINARY_URL: real uploads are not mocked in browser tests',
  );
  test.setTimeout(420_000);
  await openManager(page);

  await page.getByLabel('Text with one image and one video').check();
  const videoSlot = page.getByTestId('hero-slot-2');
  await videoSlot.getByLabel('Uploaded media').check();
  const clip = await makeVideo(browser);
  await videoSlot.getByTestId('upload-input-upload-video').setInputFiles(clip);
  await attached(videoSlot, clip.name, 'video');
  const videoId = await publicIdOf(page, clip.name);

  // Separate phone image for the first slot.
  const imageSlot = page.getByTestId('hero-slot-1');
  await imageSlot.getByTestId('upload-input-upload').setInputFiles({
    name: 'hero-mobile.png',
    mimeType: 'image/png',
    buffer: await makeImage(browser, 'E2E mobile', '#d9c0e7'),
  });
  await attached(imageSlot, 'hero-mobile.png', 'image');
  const mobileId = await publicIdOf(page, 'hero-mobile.png');
  const desktopId = await publicIdOf(page, 'hero-second.png');
  await saveDraft(page);
  await publish(page);

  // Desktop: the video plays, muted and inline, without browser controls.
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await desk.goto('/');
  const video = desk.locator('#main video');
  await expect(video).toHaveCount(1);
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0), {
      timeout: 30_000,
    })
    .toBe(true);
  expect(
    await video.evaluate((v: HTMLVideoElement) => ({
      muted: v.muted,
      inline: v.playsInline,
      controls: v.controls,
    })),
  ).toEqual({ muted: true, inline: true, controls: false });
  expect(await video.getAttribute('src')).toMatch(
    /\/video\/upload\/ac_none,br_2m,c_limit,h_1280,q_auto,vc_h264,w_1280\/.+\.mp4$/,
  );
  expect(await video.getAttribute('src')).toContain(videoId);
  await desk.getByRole('button', { name: 'Pause background video' }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(desk.getByRole('button', { name: 'Play background video' })).toBeVisible();
  const desktopImg = await desk
    .locator('#main section[aria-labelledby="hero-title"] img')
    .first()
    .evaluate((i: HTMLImageElement) => i.currentSrc);
  await desk.screenshot({ path: 'test-results/homepage-video-desktop.png' });
  await desk.close();

  // Phone: the mobile image replaces the desktop one, and the phone rendition of the video is used.
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await phone.goto('/');
  const phoneImg = phone.locator('#main section[aria-labelledby="hero-title"] img').first();
  await expect.poll(() => phoneImg.evaluate((i: HTMLImageElement) => i.currentSrc)).not.toBe('');
  const phoneSrc = await phoneImg.evaluate((i: HTMLImageElement) => i.currentSrc);
  // Exactly the phone asset on the phone, and exactly the desktop asset on desktop.
  expect(phoneSrc).toContain(mobileId);
  expect(desktopImg).toContain(desktopId);
  const phoneVideo = phone.locator('#main video');
  await phoneVideo.scrollIntoViewIfNeeded();
  await expect
    .poll(() => phoneVideo.getAttribute('src'), { timeout: 20_000 })
    .toMatch(/br_1m,c_limit,h_960,q_auto,vc_h264,w_960\/.+\.mp4$/);
  expect((await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390).toBe(true);
  await phone.screenshot({ path: 'test-results/homepage-video-mobile.png', fullPage: false });
  await phone.close();
});

test('reduced motion: the video waits for the visitor and the poster stays', async ({
  browser,
}) => {
  test.skip(!cloudinaryConfigured, 'Depends on the uploaded video from the previous test');
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/');
  const video = page.locator('#main video');
  await page.waitForTimeout(2000);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  await ctx.close();
});

test('failed uploads are reported and leave the library unchanged', async ({ page }) => {
  await openManager(page);
  await panel(page, 'Media library').click();
  const input = page.getByTestId('upload-input-upload-media');

  // Rejected in the browser: content is not an image even though the name says .png.
  await input.setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<html>not an image</html>'),
  });
  await expect(page.getByText('Upload failed').first()).toBeVisible();
  await expect(page.getByText(/Unsupported file/).first()).toBeVisible();

  // Rejected by the server (simulated media-host failure): the message reaches the admin.
  await page.route('**/api/v1/admin/homepage/media', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'The image could not be uploaded. Please try again.' }),
        })
      : route.continue(),
  );
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await input.setInputFiles({ name: 'ok.png', mimeType: 'image/png', buffer: png });
  await expect(
    page.getByText('The image could not be uploaded. Please try again.').first(),
  ).toBeVisible();
  await page.unroute('**/api/v1/admin/homepage/media');
  await expect(page.getByRole('button', { name: /Open ok\.png/ })).toHaveCount(0);
});

test('admin reorders and hides sections, then restores the previous version', async ({
  page,
  browser,
}) => {
  const API = 'http://localhost:4100/api/v1/homepage';
  await openManager(page);
  const before = await (await page.request.get(API)).json();
  const previous: number = before.version;
  const typesOf = (h: { sections: { type: string }[] }) => h.sections.map((s) => s.type);
  expect(typesOf(before)).toContain('testimonials');

  await panel(page, 'Homepage sections').click();
  const list = page.getByTestId('section-list');
  await page.getByRole('button', { name: 'Move Brand story up' }).click();
  await expect(list.locator('li').nth(4)).toHaveAttribute('data-section', 'brand-story');
  await page.getByLabel('Show Testimonials').uncheck();
  await expect(page.getByLabel('Show Testimonials')).not.toBeChecked();
  await publish(page);

  const changed = await (await page.request.get(API)).json();
  expect(changed.version).toBe(previous + 1);
  expect(typesOf(changed)).not.toContain('testimonials');
  expect(typesOf(changed).indexOf('brand-story')).toBe(4);

  // Restore the version that was live before these changes.
  await page
    .getByTestId('revision-list')
    .locator('li', { hasText: `v${previous}` })
    .getByRole('button', { name: 'Restore' })
    .click();
  await expect(
    page.getByText(new RegExp(`Version ${previous} restored and live`)).first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  const restored = await (await page.request.get(API)).json();
  expect(restored.version).toBe(previous + 2);
  expect(typesOf(restored)).toEqual(typesOf(before));
  expect(restored.hero).toEqual(before.hero);

  // Customers get it without a deployment.
  const customer = await browser.newPage();
  await customer.goto('/');
  await expect(heroHeading(customer)).toHaveText(
    `${before.hero.heading} ${before.hero.headingHighlight}`,
  );
  await customer.close();
});
