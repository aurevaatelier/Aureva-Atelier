import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { ADMIN } from './global-setup';

/*
 * Product reviews, end to end. Photo uploads here are REAL Cloudinary uploads into the separate
 * aureva/e2e-reviews folder (removed by global-teardown); without CLOUDINARY_URL the photo steps
 * are skipped, never mocked. Reviewer eligibility comes from a real order delivered through the
 * admin API. The extra published reviews used for sorting/filtering are TEST FIXTURES written
 * straight into the throwaway aureva_e2e database.
 */

const API = 'http://localhost:4100/api/v1';
const REVIEWER = {
  name: 'Meera Kapoor',
  email: 'e2e.reviewer@example.com',
  password: 'Reviewer1!x',
};
const ADDRESS = {
  fullName: 'Meera Kapoor',
  phone: '9876543210',
  email: REVIEWER.email,
  houseNumber: '4',
  street: 'Hazratganj',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  country: 'IN',
};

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

let productId = '';

async function adminToken(request: APIRequestContext) {
  const r = await request.post(`${API}/auth/admin/login`, {
    data: { email: ADMIN.email, password: ADMIN.password },
  });
  return (await r.json()).tokens.accessToken as string;
}

/** Registers the reviewer, orders the test dress and has the admin deliver it. */
async function deliveredReviewer(request: APIRequestContext) {
  await request.post(`${API}/auth/register`, {
    data: { ...REVIEWER, confirmPassword: REVIEWER.password },
  });
  const login = await request.post(`${API}/auth/login`, {
    data: { email: REVIEWER.email, password: REVIEWER.password },
  });
  expect(login.ok()).toBeTruthy();
  const headers = { Authorization: `Bearer ${(await login.json()).tokens.accessToken}` };
  const product = await (await request.get(`${API}/products/test-dress`)).json();
  productId = product.id;
  const variantId = product.colors[0].sizes.find((s: { size: string }) => s.size === 'M').variantId;
  expect(
    (await request.post(`${API}/cart/items`, { headers, data: { variantId, quantity: 1 } })).ok(),
  ).toBeTruthy();
  const placed = await request.post(`${API}/checkout/orders`, {
    headers,
    data: {
      contact: { email: REVIEWER.email, phone: ADDRESS.phone },
      address: ADDRESS,
      shippingMethod: 'STANDARD',
      paymentMethod: 'COD',
      idempotencyKey: `e2e-review-${Date.now()}-padding-xxxxxxxx`,
    },
  });
  expect(placed.status()).toBe(201);
  const { orderNumber } = await placed.json();
  const order = await (await request.get(`${API}/orders/${orderNumber}`, { headers })).json();
  const admin = { Authorization: `Bearer ${await adminToken(request)}` };
  for (const [status, extra] of [
    ['PROCESSING', {}],
    ['PACKED', {}],
    ['SHIPPED', { carrier: 'BlueDart', trackingNumber: 'E2E1' }],
    ['DELIVERED', {}],
  ] as const) {
    const r = await request.patch(`${API}/admin/orders/${order.id}/status`, {
      headers: admin,
      data: { status, ...extra },
    });
    expect(r.ok(), `move to ${status}`).toBeTruthy();
  }
}

async function signIn(page: Page) {
  await page.goto('/account');
  await page.getByLabel('Email').fill(REVIEWER.email);
  await page.getByLabel('Password', { exact: true }).fill(REVIEWER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
}

async function signInAdmin(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Reviews/ }).click();
  await expect(page.getByRole('heading', { name: 'Reviews', exact: true })).toBeVisible();
}

/** A real JPEG rendered by the browser (a labelled test card, never a product photograph). */
async function testPhoto(browser: Browser, label: string): Promise<Buffer> {
  const p = await browser.newPage({ viewport: { width: 600, height: 800 } });
  await p.setContent(
    `<body style="margin:0"><div style="width:600px;height:800px;background:linear-gradient(160deg,#c9d9c0,#f8f1eb);display:flex;align-items:center;justify-content:center;font:40px Georgia">${label}</div></body>`,
  );
  const b = await p.screenshot({ type: 'jpeg', quality: 85 });
  await p.close();
  return b;
}

test('empty state: no fake ratings anywhere before a review is published', async ({
  page,
  request,
}) => {
  await deliveredReviewer(request);
  await page.goto('/products/test-dress');
  await expect(page.getByTestId('product-rating-link')).toHaveText('No reviews yet');
  const section = page.locator('#reviews');
  await expect(section.getByRole('heading', { name: 'No reviews yet' })).toBeVisible();
  await expect(
    section.getByText('Be the first to share your experience with this piece.'),
  ).toBeVisible();
  await expect(section.getByRole('link', { name: /Sign in to write a review/ })).toBeVisible();
  await page.goto('/shop');
  await expect(page.getByTestId('card-rating').first()).toBeEmpty();
});

test('a delivered customer writes a review: validation, keyboard stars, photo preview, published at once', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await signIn(page);
  await page.goto('/products/test-dress');
  await page.getByRole('link', { name: 'No reviews yet' }).click();
  await expect(page).toHaveURL(/#reviews$/);
  await page.locator('#reviews').getByRole('button', { name: 'Write a review' }).click();
  const dialog = page.getByRole('dialog', { name: 'Write a review' });
  await expect(dialog.getByText('Verified purchase')).toBeVisible();
  await expect(dialog.getByText(/Size M/)).toBeVisible();

  // Validation messages
  await dialog.getByRole('button', { name: 'Submit review' }).click();
  await expect(dialog.getByText('Choose a star rating.')).toBeVisible();
  await expect(dialog.getByText(/Write at least 10 characters/)).toBeVisible();

  // Keyboard-operable stars: focus the group, arrow to 4, then click 5.
  await dialog.getByRole('radio', { name: /^1 star/ }).focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: /^4 stars/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await dialog.getByRole('radio', { name: /^5 stars/ }).click();
  await expect(dialog.getByRole('radio', { name: /^5 stars/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await dialog.getByLabel('Title').fill('Fits beautifully');
  await dialog
    .getByLabel('Your review')
    .fill('The chikankari is delicate and the cotton breathes well in the heat.');

  if (cloudinaryConfigured) {
    await dialog.getByTestId('review-photo-input').setInputFiles([
      {
        name: 'one.jpg',
        mimeType: 'image/jpeg',
        buffer: await testPhoto(browser, 'E2E review photo 1'),
      },
      {
        name: 'two.jpg',
        mimeType: 'image/jpeg',
        buffer: await testPhoto(browser, 'E2E review photo 2'),
      },
    ]);
    const tiles = dialog.getByTestId('review-photo-tiles');
    await expect(tiles.getByRole('img')).toHaveCount(2);
    await expect(tiles.getByRole('progressbar')).toHaveCount(0, { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Remove photo 2' }).click();
    await expect(tiles.getByRole('img')).toHaveCount(1);
  }
  await page.screenshot({ path: 'test-results/reviews-form.png' });
  await dialog.getByRole('button', { name: 'Submit review' }).click();
  await expect(page.getByText('Thank you for your review!').first()).toBeVisible();
  await expect(
    page.getByText('Your review has been published successfully.').first(),
  ).toBeVisible();
  // Public immediately, updated in place (no reload, no admin approval).
  const section = page.locator('#reviews');
  await expect(section.getByText(/\(published\)/)).toBeVisible();
  await expect(page.getByTestId('review-average')).toHaveText('5.0');
  await expect(page.getByTestId('review-count')).toHaveText('1 review');
  await expect(section.getByTestId('review-item').first()).toContainText('Fits beautifully');
  if (cloudinaryConfigured) {
    await expect(section.getByTestId('review-gallery').getByRole('button')).toHaveCount(1);
  }
  await expect(page.getByText(/approval|checked before/i)).toHaveCount(0);
  await page.goto('/account/reviews');
  await expect(page.getByTestId('review-status')).toHaveText('Published');
  await page.screenshot({ path: 'test-results/reviews-account.png', fullPage: true });
});

test('admin moderates after publication: hide with a reason, restore; real numbers everywhere', async ({
  page,
  browser,
}) => {
  await signInAdmin(page);
  await expect(page.getByTestId('review-stats')).not.toContainText('Pending');
  const row = page.getByTestId('review-table').locator('tr', { hasText: 'Fits beautifully' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Review' }).click();
  const panel = page.getByTestId('review-panel');
  await expect(panel.getByText('The chikankari is delicate')).toBeVisible();
  if (cloudinaryConfigured) {
    // Admins see the customer's photos (signed URLs) in the panel.
    const preview = panel.getByRole('button', { name: 'Enlarge photo' }).locator('img');
    await expect
      .poll(() => preview.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), {
        timeout: 30_000,
      })
      .toBe(true);
  }
  await page.screenshot({ path: 'test-results/reviews-admin.png', fullPage: true });
  await expect(panel.getByTestId('panel-status')).toHaveText('published');
  // No approval step in the normal workflow.
  await expect(panel.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0);

  // Hide (a reason is required) -> out of the public page and rating; restore -> back.
  page.once('dialog', (d) => void d.accept('Checking a customer report'));
  await panel.getByRole('button', { name: 'Hide…' }).click();
  await expect(panel.getByTestId('panel-status')).toHaveText('hidden');
  const check = await browser.newPage();
  await check.goto('/products/test-dress');
  await expect(
    check.locator('#reviews').getByRole('heading', { name: 'No reviews yet' }),
  ).toBeVisible();
  await check.close();
  await panel.getByRole('button', { name: 'Restore' }).click();
  await expect(panel.getByTestId('panel-status')).toHaveText('published');

  const shopper = await browser.newPage();
  await shopper.goto('/products/test-dress');
  await expect(shopper.getByTestId('review-average')).toHaveText('5.0');
  await expect(shopper.getByTestId('review-count')).toHaveText('1 review');
  const item = shopper.getByTestId('review-item').first();
  await expect(item.getByText('Meera K.')).toBeVisible();
  await expect(item.getByText('Verified purchase')).toBeVisible();
  await expect(item.getByText('Blue · Size M')).toBeVisible();
  await expect(shopper.getByText(REVIEWER.email)).toHaveCount(0);
  await expect(shopper.getByTestId('product-rating-link')).toContainText('5.0 (1)');

  if (cloudinaryConfigured) {
    // Customer photo gallery and full-screen viewer (keyboard + close).
    const gallery = shopper.getByTestId('review-gallery');
    await expect(gallery.getByRole('button')).toHaveCount(1);
    await gallery.getByRole('button').first().click();
    const viewer = shopper.getByRole('dialog', { name: 'Customer photo' });
    await expect(viewer.getByRole('img', { name: /Customer photo 1 of 1/ })).toBeVisible();
    await expect(viewer.getByText('The chikankari is delicate')).toBeVisible();
    await shopper.screenshot({ path: 'test-results/reviews-lightbox.png' });
    await shopper.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
  }
  await shopper.goto('/shop');
  await expect(shopper.getByTestId('card-rating').first()).toContainText('5.0 (1)');
  await shopper.close();
});

test('sorting and filtering run on the server', async ({ page }) => {
  // Fixtures: three more published, verified reviews from other (seeded) customers.
  const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
  const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL } } });
  try {
    for (const [i, rating, body] of [
      [1, 2, 'The colour was darker than the photographs suggested.'],
      [2, 4, 'Lovely fabric, the sleeves run a little long on me.'],
      [3, 1, 'Seams came loose after the first wash, disappointed.'],
    ] as const) {
      const u = await prisma.user.create({
        data: { email: `fixture${i}@example.com`, name: `Fixture Person${i}`, passwordHash: 'x' },
      });
      await prisma.review.create({
        data: {
          productId,
          userId: u.id,
          rating,
          body,
          title: `Fixture ${i}`,
          status: 'PUBLISHED',
          isVerifiedPurchase: true,
          publishedAt: new Date(Date.now() - i * 60_000),
        },
      });
    }
    await prisma.$executeRaw`UPDATE products SET "ratingCount" = (SELECT count(*) FROM reviews WHERE "productId" = ${productId} AND status = 'PUBLISHED'), "ratingSum" = (SELECT sum(rating) FROM reviews WHERE "productId" = ${productId} AND status = 'PUBLISHED') WHERE id = ${productId}`;
  } finally {
    await prisma.$disconnect();
  }

  await page.goto('/products/test-dress');
  await expect(page.getByTestId('review-average')).toHaveText('3.0'); // (5+2+4+1)/4
  const list = page.getByTestId('review-list');
  const ratingsShown = async () =>
    list
      .getByTestId('review-item')
      .evaluateAll((els) =>
        els.map((e) => Number(e.querySelector('[role="img"]')?.getAttribute('aria-label')?.[0])),
      );
  await page.getByLabel('Sort by').selectOption('lowest');
  await expect.poll(ratingsShown).toEqual([1, 2, 4, 5]);
  await page.getByLabel('Sort by').selectOption('highest');
  await expect.poll(ratingsShown).toEqual([5, 4, 2, 1]);
  // A low rating is shown like any other; the 1-star filter isolates it.
  await page
    .getByRole('group', { name: 'Filter reviews' })
    .getByRole('button', { name: '1 ★' })
    .click();
  await expect.poll(ratingsShown).toEqual([1]);
  await expect(page.getByText('1 review · 1 star')).toBeVisible();
  await page
    .getByRole('group', { name: 'Filter reviews' })
    .getByRole('button', { name: 'All' })
    .click();
  await expect.poll(ratingsShown).toHaveLength(4);
  if (cloudinaryConfigured) {
    await page
      .getByRole('group', { name: 'Filter reviews' })
      .getByRole('button', { name: 'With photos' })
      .click();
    await expect.poll(ratingsShown).toEqual([5]);
  }
  await page.screenshot({ path: 'test-results/reviews-section-desktop.png', fullPage: true });
});

test('mobile: the review section and form fit a phone screen', async ({ browser }) => {
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await phone.goto('/products/test-dress');
  await phone.locator('#reviews').scrollIntoViewIfNeeded();
  await expect(phone.getByTestId('review-average')).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.locator('#reviews').screenshot({ path: 'test-results/reviews-section-mobile.png' });
  await phone.close();
});

test('the customer edits (stays published, rating recomputed) and then deletes their review', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/account/reviews');
  const own = page
    .getByTestId('own-reviews')
    .locator('li', { hasText: 'Fits beautifully' })
    .first();
  await expect(own.getByTestId('review-status')).toHaveText('Published');
  await own.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit your review' });
  await dialog.getByRole('radio', { name: /^4 stars/ }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your changes have been published.').first()).toBeVisible();
  await expect(page.getByTestId('review-status').first()).toHaveText('Published');

  // Still public, with the new rating: (4+2+4+1)/4 = 2.75 -> 2.8
  const shopper = await page.context().browser()!.newPage();
  await shopper.goto('/products/test-dress');
  await expect(shopper.getByTestId('review-average')).toHaveText('2.8');
  await expect(shopper.getByTestId('review-count')).toHaveText('4 reviews');
  await shopper.close();

  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('own-reviews').getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Review deleted').first()).toBeVisible();
  await expect(page.getByText('You have not written any reviews yet.')).toBeVisible();
  // ...and the piece is back in "Waiting for your review".
  await expect(
    page.getByTestId('eligible-list').getByRole('button', { name: 'Write a review' }),
  ).toBeVisible();
});
