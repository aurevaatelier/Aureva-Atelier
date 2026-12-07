import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');

const API = 'http://localhost:4100/api/v1';
const SHOTS = join(__dirname, '..', 'docs', 'guest-order-linking', 'screenshots');
const EMAIL = 'linked.guest@example.com';
const PASSWORD = 'Passw0rd!x';

const ADDRESS = {
  fullName: 'Meera Kapoor',
  phone: '9876543210',
  email: EMAIL,
  houseNumber: '7',
  street: 'Hazratganj',
  landmark: '',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  country: 'IN',
};

/** A signed-out checkout (no Authorization header, only a guest bag token). */
async function guestOrder(request: APIRequestContext, size: 'S' | 'M' = 'S'): Promise<string> {
  const product = await (await request.get(`${API}/products/test-dress`)).json();
  const variantId = product.colors[0].sizes.find((s: { size: string }) => s.size === size)
    .variantId as string;
  const add = await request.post(`${API}/cart/items`, { data: { variantId, quantity: 1 } });
  expect(add.ok()).toBeTruthy();
  const cartToken = (await add.json()).cartToken as string;
  const placed = await request.post(`${API}/checkout/orders`, {
    headers: { 'X-Cart-Token': cartToken },
    data: {
      contact: { email: EMAIL, phone: ADDRESS.phone },
      address: ADDRESS,
      shippingMethod: 'STANDARD',
      paymentMethod: 'COD',
      idempotencyKey: `e2e-guest-${Date.now()}-${Math.random().toString(36).slice(2)}-pad`,
    },
  });
  expect(placed.status()).toBe(201);
  return (await placed.json()).orderNumber as string;
}

/** The verification link is only queued (no e-mail provider in e2e): read it from the outbox. */
async function verificationPath(): Promise<string> {
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });
  try {
    const n = await prisma.notification.findFirstOrThrow({
      where: { template: 'email_verification', toEmail: EMAIL },
      orderBy: { createdAt: 'desc' },
    });
    const url = new URL((n.payload as { orderUrl: string }).orderUrl);
    return `${url.pathname}${url.search}`;
  } finally {
    await prisma.$disconnect();
  }
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

test.describe.configure({ mode: 'serial' });

let first: string;
let second: string;

test('guest orders appear in My Orders after the new account confirms its email', async ({
  page,
  request,
}) => {
  first = await guestOrder(request, 'S');
  second = await guestOrder(request, 'M');

  // Register with the same address in the browser.
  await page.goto('/account/register');
  await page.getByLabel('Full name').fill(ADDRESS.fullName);
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  // Unverified: a gentle prompt, and no guest orders yet.
  await expect(page.getByTestId('verify-email-notice')).toBeVisible();
  await expect(page.getByText('You haven’t placed any orders yet.')).toBeVisible();
  await shot(page, '1-account-unverified');
  await page.goto('/account/orders');
  await expect(page.getByText('No orders yet')).toBeVisible();

  // Open the link from the verification e-mail and confirm.
  await page.goto(await verificationPath());
  await expect(page).toHaveURL(/verify-email/);
  await page.getByRole('button', { name: 'Confirm my email' }).click();
  await expect(page.getByText('Email confirmed')).toBeVisible();
  await expect(page.getByTestId('linked-notice')).toHaveText(
    'Your previous orders have been linked to your account.',
  );
  await shot(page, '2-email-confirmed');

  await page.getByRole('button', { name: 'View my orders' }).click();
  await expect(page).toHaveURL(/\/account\/orders$/);
  await expect(page.getByText(first)).toBeVisible();
  await expect(page.getByText(second)).toBeVisible();
  await shot(page, '3-my-orders-linked');

  // Full order details for a linked order (tracking timeline, cancel action).
  await page.getByText(first).click();
  await expect(page.getByRole('heading', { name: new RegExp(first) })).toBeVisible();
  await expect(page.getByRole('button', { name: /cancel order/i })).toBeVisible();
  await shot(page, '4-linked-order-detail');

  // The overview prompt is gone now that the address is confirmed.
  await page.goto('/account');
  await expect(page.getByText(first)).toBeVisible();
  await expect(page.getByTestId('verify-email-notice')).toHaveCount(0);
});

test('a guest order placed later shows up after signing in on another device', async ({
  browser,
  request,
}) => {
  const third = await guestOrder(request, 'S');

  const device = await browser.newContext();
  const page = await device.newPage();
  await page.goto('/account');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('linked-notice')).toBeVisible();

  await page.goto('/account/orders');
  for (const n of [first, second, third]) await expect(page.getByText(n)).toBeVisible();
  // Each order appears exactly once.
  await expect(page.getByRole('listitem').filter({ hasText: third })).toHaveCount(1);
  await shot(page, '5-another-device');

  // Reload: still there, no duplicates, no repeated notice.
  await page.reload();
  await expect(page.getByText(third)).toBeVisible();
  await expect(page.getByTestId('linked-notice')).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: first })).toHaveCount(1);
  await device.close();
});

test('another customer cannot open a linked order', async ({ page, request }) => {
  const reg = await request.post(`${API}/auth/register`, {
    data: { name: 'Other Person', email: 'other.person@example.com', password: PASSWORD },
  });
  expect(reg.status()).toBe(201);
  const token = (await reg.json()).tokens.accessToken as string;
  const res = await request.get(`${API}/orders/${first}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status()).toBe(404);

  // In the browser too: the order page shows "not found" for someone else.
  await page.goto('/account');
  await page.getByLabel('Email').fill('other.person@example.com');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
  await page.goto('/account/orders');
  await expect(page.getByText('No orders yet')).toBeVisible();
  await page.goto(`/account/orders/${first}`);
  await expect(page.getByRole('heading', { name: first })).toHaveCount(0);
});
