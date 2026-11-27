import { expect, test } from '@playwright/test';
import { CUSTOMER } from './global-setup';

test.describe.configure({ mode: 'serial' });

async function saveTestProduct(page: import('@playwright/test').Page) {
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Add Test Dress to wishlist' }).click();
  await expect(page.getByRole('link', { name: 'Wishlist (1)' })).toBeVisible();
}

test('guest wishlist persists, can be removed, and shows the premium empty state', async ({
  page,
}) => {
  await saveTestProduct(page);
  await page.reload();
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Your Wishlist' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Test Dress' })).toBeVisible();
  await page.screenshot({ path: 'test-results/wishlist-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Remove Test Dress from wishlist' }).click();
  await expect(page.getByRole('heading', { name: 'Your wishlist is waiting.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Explore Collection' })).toHaveAttribute(
    'href',
    '/shop',
  );
});

test('guest wishlist merges on sign-in and variant selection adds to the existing bag', async ({
  page,
}) => {
  await saveTestProduct(page);
  await page.goto('/account');
  await page.getByLabel('Email').fill(CUSTOMER.email);
  await page.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Test Dress' })).toBeVisible();
  await page.getByRole('button', { name: 'Add to Bag' }).click();
  await expect(page.getByRole('dialog', { name: 'Test Dress' })).toBeVisible();
  await page.getByRole('button', { name: 'S', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add to Bag' }).click();
  await expect(page.getByRole('button', { name: /Open bag \(1\)/ })).toBeVisible();
});

test('API save failure rolls back the optimistic heart and mobile layout stays within the viewport', async ({
  page,
}) => {
  await page.route('**/api/v1/wishlist/guest-products**', (route) =>
    route.fulfill({ status: 503, body: JSON.stringify({ message: 'Unavailable' }) }),
  );
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Add Test Dress to wishlist' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Could not update your wishlist' }),
  ).toContainText(/unavailable/i);
  await expect(page.getByRole('link', { name: 'Wishlist (0)' })).toBeVisible();

  await page.unroute('**/api/v1/wishlist/guest-products**');
  await page.getByRole('button', { name: 'Add Test Dress to wishlist' }).click();
  await expect(page.getByRole('link', { name: 'Wishlist (1)' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Test Dress' })).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('main img')
        .first()
        .evaluate((image) => (image as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(dimensions.width).toBeLessThanOrEqual(dimensions.viewport);
  await page.screenshot({ path: 'test-results/wishlist-mobile.png', fullPage: true });
});
