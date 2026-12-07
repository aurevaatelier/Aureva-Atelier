import { expect, test } from '@playwright/test';
import { CUSTOMER } from './global-setup';

test.describe.configure({ mode: 'serial' });

async function saveTestProduct(page: import('@playwright/test').Page) {
  await page.goto('/shop');
  await page.getByRole('button', { name: 'Add Test Dress to wishlist' }).click();
  await expect(page.getByRole('link', { name: 'Wishlist (1)' })).toBeVisible();
}

async function wishlistColumnCount(page: import('@playwright/test').Page) {
  return page
    .getByTestId('wishlist-grid')
    .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
}

test('guest wishlist persists, can be removed, and shows the premium empty state', async ({
  page,
}) => {
  await saveTestProduct(page);
  await page.reload();
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Your Wishlist' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Test Dress' })).toBeVisible();
  expect(await wishlistColumnCount(page)).toBe(4);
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

test('unavailable sizes are disabled in the add-to-bag selector', async ({ page }) => {
  await saveTestProduct(page);
  await page.goto('/wishlist');
  await page.getByRole('button', { name: 'Add to Bag' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'XL', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Add to Bag' })).toBeDisabled();
});

test('logging out clears the previous account wishlist from the storefront', async ({ page }) => {
  await page.goto('/account');
  await page.getByLabel('Email').fill(CUSTOMER.email);
  await page.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
  await page.goto('/shop');
  const addHeart = page.getByRole('button', { name: 'Add Test Dress to wishlist' });
  if (await addHeart.count()) await addHeart.click();
  await expect(page.getByRole('link', { name: 'Wishlist (1)' })).toBeVisible();
  await page.goto('/account');
  await page.getByRole('button', { name: 'Logout' }).click();
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Your wishlist is waiting.' })).toBeVisible();
});

test('API save failure rolls back the optimistic heart and mobile layout stays within the viewport', async ({
  page,
}) => {
  await page.route('**/api/v1/wishlist/guest-products**', (route) =>
    route.fulfill({ status: 500, body: JSON.stringify({ message: 'Unavailable' }) }),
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
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/wishlist');
  await expect(page.getByRole('heading', { name: 'Test Dress' })).toBeVisible();
  expect(await wishlistColumnCount(page)).toBe(3);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  expect(await wishlistColumnCount(page)).toBe(2);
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
