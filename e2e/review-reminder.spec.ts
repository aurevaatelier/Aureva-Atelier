import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { ADMIN } from './global-setup';

/*
 * The homepage "Your order has arrived!" review popup, end to end. The customer's order is real
 * (placed through checkout, delivered through the admin API). The second product and the one
 * cooldown reset are TEST FIXTURES written straight into the throwaway aureva_e2e database.
 * Photo uploads are REAL (aureva/e2e-reviews, removed by global-teardown), skipped without
 * CLOUDINARY_URL.
 */

const API = 'http://localhost:4100/api/v1';
const CUSTOMER = { name: 'Lata Iyer', email: 'e2e.reminder@example.com', password: 'Reminder1!x' };
const ADDRESS = {
  fullName: CUSTOMER.name,
  phone: '9876501234',
  email: CUSTOMER.email,
  houseNumber: '7',
  street: 'Aminabad',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226018',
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

function prismaClient() {
  const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
  const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
  return new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL } } });
}

/** Fixture: a second piece to order, so the popup has "1 of 2". */
async function secondProduct(): Promise<string> {
  const prisma = prismaClient();
  try {
    const existing = await prisma.productVariant.findFirst({ where: { color: 'Ivory', product: { slug: 'e2e-garden-kurta' } } });
    if (existing) return existing.id;
    const dress = await prisma.product.findUniqueOrThrow({
      where: { slug: 'test-dress' },
      include: { images: true },
    });
    const p = await prisma.product.create({
      data: {
        name: 'Garden Kurta',
        slug: 'e2e-garden-kurta',
        status: 'ACTIVE',
        basePrice: 150000,
        categoryId: dress.categoryId,
        images: dress.images[0]
          ? { create: { url: dress.images[0].url, altText: 'Garden Kurta', isPrimary: true } }
          : undefined,
      },
    });
    const v = await prisma.productVariant.create({
      data: { productId: p.id, size: 'L', color: 'Ivory' },
    });
    await prisma.inventory.create({ data: { variantId: v.id, quantity: 10 } });
    return v.id;
  } finally {
    await prisma.$disconnect();
  }
}

async function customerWithDeliveredOrder(request: APIRequestContext) {
  await request.post(`${API}/auth/register`, {
    data: { ...CUSTOMER, confirmPassword: CUSTOMER.password },
  });
  const login = await request.post(`${API}/auth/login`, {
    data: { email: CUSTOMER.email, password: CUSTOMER.password },
  });
  expect(login.ok()).toBeTruthy();
  const headers = { Authorization: `Bearer ${(await login.json()).tokens.accessToken}` };
  const dress = await (await request.get(`${API}/products/test-dress`)).json();
  const dressVariant = dress.colors[0].sizes.find(
    (s: { size: string }) => s.size === 'S',
  ).variantId;
  for (const variantId of [dressVariant, await secondProduct()]) {
    const r = await request.post(`${API}/cart/items`, {
      headers,
      data: { variantId, quantity: 1 },
    });
    expect(r.ok()).toBeTruthy();
  }
  const placed = await request.post(`${API}/checkout/orders`, {
    headers,
    data: {
      contact: { email: CUSTOMER.email, phone: ADDRESS.phone },
      address: ADDRESS,
      shippingMethod: 'STANDARD',
      paymentMethod: 'COD',
      idempotencyKey: `e2e-reminder-${Date.now()}-padding-xxxxxxxx`,
    },
  });
  expect(placed.status()).toBe(201);
  const order = await (
    await request.get(`${API}/orders/${(await placed.json()).orderNumber}`, { headers })
  ).json();
  const adminLogin = await request.post(`${API}/auth/admin/login`, {
    data: { email: ADMIN.email, password: ADMIN.password },
  });
  const admin = { Authorization: `Bearer ${(await adminLogin.json()).tokens.accessToken}` };
  for (const [status, extra] of [
    ['PROCESSING', {}],
    ['PACKED', {}],
    ['SHIPPED', { carrier: 'BlueDart', trackingNumber: 'E2E-R1' }],
    ['DELIVERED', {}],
    // a repeated delivery event is refused by the lifecycle, and could not duplicate anything
  ] as const) {
    const r = await request.patch(`${API}/admin/orders/${order.id}/status`, {
      headers: admin,
      data: { status, ...extra },
    });
    expect(r.ok(), `move to ${status}`).toBeTruthy();
  }
  return headers;
}

async function signIn(page: Page) {
  await page.goto('/account');
  await page.getByLabel('Email').fill(CUSTOMER.email);
  await page.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
}

async function testPhoto(browser: Browser, label: string): Promise<Buffer> {
  const p = await browser.newPage({ viewport: { width: 600, height: 800 } });
  await p.setContent(
    `<body style="margin:0"><div style="width:600px;height:800px;background:linear-gradient(160deg,#e8d9c0,#f8f1eb);display:flex;align-items:center;justify-content:center;font:40px Georgia">${label}</div></body>`,
  );
  const b = await p.screenshot({ type: 'jpeg', quality: 85 });
  await p.close();
  return b;
}

const reminderCalls = (page: Page) => {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/account/review-reminders') && r.method() === 'GET') calls.push(r.url());
  });
  return calls;
};

let customerHeaders: Record<string, string> = {};

// Leave the shared test products as we found them (the review specs expect no reviews yet):
// delete this customer's reviews through the customer API, which recomputes the ratings.
test.afterAll(async ({ request }) => {
  const login = await request.post(`${API}/auth/login`, {
    data: { email: CUSTOMER.email, password: CUSTOMER.password },
  });
  if (!login.ok()) return;
  const headers = { Authorization: `Bearer ${(await login.json()).tokens.accessToken}` };
  const mine = await (await request.get(`${API}/account/reviews`, { headers })).json();
  for (const r of mine.reviews ?? []) {
    expect((await request.delete(`${API}/reviews/${r.id}`, { headers })).ok()).toBeTruthy();
  }
});

test('guests never see the popup or trigger a reminder request', async ({ page, request }) => {
  customerHeaders = await customerWithDeliveredOrder(request);
  const calls = reminderCalls(page);
  await page.goto('/');
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('review-reminder')).toHaveCount(0);
  expect(calls).toHaveLength(0);
});

test('desktop: popup -> stars carried into the form -> published -> next piece -> Maybe Later', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  await signIn(page);
  const calls = reminderCalls(page);
  await page.goto('/');
  const popup = page.getByTestId('review-reminder');
  await expect(popup.getByRole('heading', { name: 'Your order has arrived!' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(popup.getByText('We hope you love your new Aureva piece.')).toBeVisible();
  await expect(popup.getByTestId('reminder-progress')).toHaveText('1 of 2 pieces');
  await expect(popup.getByText('Delivered', { exact: true })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Maybe Later' })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Close' })).toBeVisible();
  // Centred on desktop.
  const box = (await popup.locator('[data-sheet]').boundingBox())!;
  const vp = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(4);
  expect(box.y).toBeGreaterThan(8);
  await page.waitForTimeout(400); // entrance animation
  await page.screenshot({ path: 'test-results/review-reminder-desktop.png' });

  const firstName = (await popup.locator('.font-display').first().textContent())!.trim();
  await popup.getByRole('radio', { name: /^2 stars/ }).click();
  await popup.getByRole('button', { name: 'Write a Review' }).click();
  // The same review form, inside the same sheet (never two dialogs), with the stars carried over.
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(popup.getByRole('heading', { name: 'Write a review' })).toBeVisible();
  await expect(popup.getByRole('radio', { name: /^2 stars/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await popup
    .getByLabel('Your review')
    .fill('Pretty embroidery, but the fabric felt thinner than I expected.');
  if (cloudinaryConfigured) {
    await popup.getByTestId('review-photo-input').setInputFiles([
      {
        name: 'r1.jpg',
        mimeType: 'image/jpeg',
        buffer: await testPhoto(browser, 'Reminder photo'),
      },
    ]);
    await expect(popup.getByTestId('review-photo-tiles').getByRole('progressbar')).toHaveCount(0, {
      timeout: 60_000,
    });
  }
  await popup.getByRole('button', { name: 'Submit review' }).click();
  await expect(popup.getByRole('heading', { name: 'Thank you for your review!' })).toBeVisible();
  await expect(popup.getByText('Your review has been published successfully.')).toBeVisible();
  await page.screenshot({ path: 'test-results/review-reminder-submitted.png' });

  // The review is public straight away, with its 2-star rating counted.
  const slug = firstName === 'Garden Kurta' ? 'e2e-garden-kurta' : 'test-dress';
  const product = await (await request.get(`${API}/products/${slug}`)).json();
  const reviews = await (await request.get(`${API}/products/${product.id}/reviews`)).json();
  expect(
    reviews.items.map((r: { body: string; rating: number }) => [r.rating, r.body]),
  ).toContainEqual([2, 'Pretty embroidery, but the fabric felt thinner than I expected.']);
  if (cloudinaryConfigured) expect(reviews.items[0].photos).toHaveLength(1);

  await popup.getByRole('button', { name: 'Review the next piece (2 of 2)' }).click();
  await expect(popup.getByTestId('reminder-progress')).toHaveText('2 of 2 pieces');
  await expect(popup.locator('.font-display').first()).not.toHaveText(firstName);
  await popup.getByRole('button', { name: 'Maybe Later' }).click();
  await expect(popup).toHaveCount(0);

  // The reviewed piece is gone for good; the other waits 72 hours - on every device.
  const due = await (
    await request.get(`${API}/account/review-reminders`, { headers: customerHeaders })
  ).json();
  expect(due).toEqual([]);
  await page.goto('/');
  await page.waitForLoadState('load');
  await page.waitForTimeout(2000);
  await expect(page.getByTestId('review-reminder')).toHaveCount(0);
  expect(calls.length).toBeLessThanOrEqual(2); // one per page load, never polled
});

test('mobile: a bottom sheet, closed with the close icon', async ({ browser, request }) => {
  // Fixture: pretend the 72-hour cooldown of the remaining piece has passed.
  const prisma = prismaClient();
  try {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: CUSTOMER.email } });
    await prisma.reviewReminder.updateMany({
      where: { userId: u.id, completedAt: null },
      data: { nextReminderAt: new Date(Date.now() - 1000) },
    });
  } finally {
    await prisma.$disconnect();
  }
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await signIn(phone);
  await phone.goto('/');
  const popup = phone.getByTestId('review-reminder');
  await expect(popup.getByRole('heading', { name: 'Your order has arrived!' })).toBeVisible({
    timeout: 30_000,
  });
  await phone.waitForTimeout(500);
  const box = (await popup.locator('[data-sheet]').boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(844); // anchored to the bottom
  expect(box.width).toBe(390);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: 'test-results/review-reminder-mobile.png' });
  await popup.getByRole('button', { name: 'Close' }).click();
  await expect(popup).toHaveCount(0);
  const due = await (
    await request.get(`${API}/account/review-reminders`, { headers: customerHeaders })
  ).json();
  expect(due).toEqual([]);
  await phone.close();
});
