import { expect, test } from '@playwright/test';

/** The API sleeps when idle: reads are retried, writes are sent exactly once. */
const API = 'http://localhost:4100/api/v1';

test('a sleeping server: reads are retried and the page recovers', async ({ page }) => {
  let calls = 0;
  await page.route(`${API}/cart`, async (route) => {
    calls += 1;
    if (calls <= 2) return route.fulfill({ status: 503, body: '' });
    return route.continue();
  });
  await page.goto('/cart');
  await expect.poll(() => calls, { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  await expect(page.getByText(/your bag is empty/i).first()).toBeVisible();
});

test('a failed write is never retried and is explained', async ({ page }) => {
  let posts = 0;
  await page.route(`${API}/auth/login`, async (route) => {
    if (route.request().method() === 'POST') posts += 1;
    return route.fulfill({ status: 503, body: '' });
  });
  await page.goto('/account');
  await page.getByLabel('Email').fill('someone@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Passw0rd!x');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByText(/could not reach our server/i)).toBeVisible();
  // Give any (wrong) automatic retry time to happen before counting.
  await page.waitForTimeout(8_000);
  expect(posts).toBe(1);
});

test('support pages resolve and unfinished drafts are labelled', async ({ page }) => {
  for (const path of ['contact', 'shipping', 'faq', 'privacy-policy', 'terms', 'cancellation-policy']) {
    const res = await page.goto(`/${path}`);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  await page.goto('/privacy-policy');
  await expect(page.getByText(/draft for review/i)).toBeVisible();
});
