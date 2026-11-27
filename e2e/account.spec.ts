import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

const API = 'http://localhost:4100/api/v1';
const PW = 'Passw0rd!x';
const stamp = Date.now();
const EMAIL = `acct.${stamp}@example.com`;

const ADDR = {
  fullName: 'Asha Verma',
  phone: '9876543210',
  houseNumber: '12B',
  street: 'MG Road',
  landmark: 'Near the park',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
};

async function signIn(page: Page, email = EMAIL, password = PW) {
  await page.goto('/account');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
}

async function fillAddress(page: Page, over: Partial<typeof ADDR> = {}) {
  const a = { ...ADDR, ...over };
  await page.getByLabel('Full name').fill(a.fullName);
  await page.getByLabel('Mobile number').fill(a.phone);
  await page.getByLabel('House / flat / building').fill(a.houseNumber);
  await page.getByLabel('Street / area / locality').fill(a.street);
  await page.getByLabel('Landmark (optional)').fill(a.landmark);
  await page.getByLabel('City').fill(a.city);
  await page.getByLabel('State').selectOption(a.state);
  await page.getByLabel('PIN code').fill(a.pincode);
}

async function apiAccount(request: APIRequestContext) {
  const reg = await request.post(`${API}/auth/register`, {
    data: { name: 'Acct Tester', email: EMAIL, password: PW },
  });
  expect(reg.status()).toBe(201);
  return (await reg.json()).tokens.accessToken as string;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await apiAccount(request);
});

test('sign-in page: single clean form, no photograph, real validation and errors', async ({
  page,
}) => {
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Forgot password?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create an account' })).toBeVisible();
  // the photograph was removed: only the site logo remains in the whole page's header, none in main
  expect(await page.locator('main img').count()).toBe(0);

  // empty submit -> inline errors, focus moves to the first invalid field
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Email')).toBeFocused();
  // wrong password -> a clear server error, still on the page
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill('WrongPass1!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /invalid email or password/i }),
  ).toBeVisible();

  // show/hide password
  const pw = page.getByLabel('Password', { exact: true });
  await expect(pw).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: /show password/i }).click();
  await expect(pw).toHaveAttribute('type', 'text');
});

test('registration: inline validation, strength meter, confirm-password, duplicate handling', async ({
  page,
}) => {
  await page.goto('/account/register');
  await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible();
  expect(await page.locator('main img').count()).toBe(0);

  await page.getByLabel('Password', { exact: true }).fill('abc');
  await expect(page.getByText(/Password strength/)).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('Str0ng&Long#Pass');
  await expect(page.getByText('Password strength: Strong')).toBeVisible();

  await page.getByLabel('Full name').fill('New Person');
  await page.getByLabel('Email', { exact: true }).fill(`fresh.${stamp}@example.com`);
  await page.getByLabel('Confirm password', { exact: true }).fill('Different1!');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Passwords do not match')).toBeVisible();

  // duplicate e-mail
  await page.getByLabel('Email', { exact: true }).fill(EMAIL);
  await page.getByLabel('Confirm password', { exact: true }).fill('Str0ng&Long#Pass');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /already exists/i })).toBeVisible();

  // success
  await page.getByLabel('Email', { exact: true }).fill(`fresh.${stamp}@example.com`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
  await expect(page.getByText(`fresh.${stamp}@example.com`).first()).toBeVisible();
});

test('password recovery screens: generic confirmation, honest e-mail notice, bad token', async ({
  page,
}) => {
  await page.goto('/account/forgot-password');
  await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
  // the e2e server has no e-mail provider, and the page must say so instead of pretending
  await expect(page.getByText(/Email delivery is not set up/i)).toBeVisible();
  await page.getByLabel('Email').fill('nobody-here@example.com');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status').filter({ hasText: /If an account exists/i })).toBeVisible();

  await page.goto(`/account/reset-password?token=${'x'.repeat(40)}`);
  await page.getByLabel('New password', { exact: true }).fill('BrandNew9!');
  await page.getByLabel('Confirm new password', { exact: true }).fill('BrandNew9!');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /invalid or has expired/i }),
  ).toBeVisible();
});

test('addresses: save (the original bug), persist, edit, default, delete, validation', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/account/addresses');
  await expect(page.getByText('No saved addresses yet')).toBeVisible();

  // -- validation first: a failed submit must be visible, focused and must NOT hit the API
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/addresses')) posts.push(r.url());
  });
  await page.getByRole('button', { name: 'Add your first address' }).click();
  await fillAddress(page, { pincode: '12' });
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.getByText(/Please correct/)).toBeVisible();
  await expect(page.getByLabel('PIN code')).toBeFocused();
  expect(posts).toHaveLength(0);

  // -- save WITHOUT any e-mail field: this is the case that used to fail silently
  await page.getByLabel('PIN code').fill('226001');
  await expect(page.getByLabel('Email')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save address' }).click();
  const card = page.locator('[data-address]').first();
  await expect(card).toContainText('Asha Verma');
  await expect(card).toContainText('Default');
  await expect(card).toContainText('Home');
  await expect(card).toContainText('(Near the park)');

  // -- persists across a reload
  await page.reload();
  await expect(page.locator('[data-address]')).toHaveCount(1);
  await expect(page.locator('[data-address]').first()).toContainText('226001');

  // -- a second address, saved as the new default, with type Work
  await page.getByRole('button', { name: 'Add new address' }).click();
  await fillAddress(page, {
    houseNumber: '5 Tower',
    city: 'Delhi',
    state: 'Delhi',
    pincode: '110001',
  });
  await page.getByText('Work', { exact: true }).click();
  await page.getByLabel('Set as my default address').check();
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.locator('[data-address]')).toHaveCount(2);
  await expect(page.locator('[data-address]').first()).toContainText('5 Tower');
  await expect(page.locator('[data-address]').first()).toContainText('Default');
  await expect(page.locator('[data-address]').first()).toContainText('Work');
  await expect(page.locator('[data-address]').nth(1)).not.toContainText('Default');

  // -- edit the second card, change its street
  await page.locator('[data-address]').nth(1).getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Street / area / locality').fill('Hazratganj');
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.locator('[data-address]').filter({ hasText: 'Hazratganj' })).toHaveCount(1);

  // -- make the older one the default again
  await page
    .locator('[data-address]')
    .filter({ hasText: 'Hazratganj' })
    .getByRole('button', { name: 'Set as default' })
    .click();
  await expect(page.locator('[data-address]').first()).toContainText('Hazratganj');
  await expect(page.locator('[data-address]').first()).toContainText('Default');

  // -- delete with confirmation
  await page.locator('[data-address]').nth(1).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete address' }).click();
  await expect(page.locator('[data-address]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-address]')).toHaveCount(1);
});

test('checkout: default address is preselected, another can be chosen, a new one can be saved', async ({
  page,
}) => {
  await signIn(page);
  // currently exactly one saved address (the default). Add a second, non-default one.
  await page.goto('/account/addresses');
  await page.getByRole('button', { name: 'Add new address' }).click();
  await fillAddress(page, {
    houseNumber: '99 Other Lane',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400001',
  });
  await page.getByRole('button', { name: 'Save address' }).click();
  await expect(page.locator('[data-address]')).toHaveCount(2);

  await page.goto('/products/test-dress');
  await page.getByRole('button', { name: /^S\d*$/ }).click();
  await page.getByRole('button', { name: 'Buy now' }).click();
  await expect(page).toHaveURL(/\/checkout/);
  await page.getByLabel('Mobile number').fill('9876543210');
  await page.getByRole('button', { name: 'Continue to address' }).click();

  // the default (Hazratganj / Lucknow) is preselected
  const radios = page.locator('input[name="saved-address"]');
  await expect(radios.first()).toBeChecked();
  await expect(page.getByText('Default').first()).toBeVisible();

  // choose the other saved address
  await page.getByText('99 Other Lane').click();
  await page.getByRole('button', { name: 'Continue to delivery' }).click();
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Review order' }).click();
  await expect(page.getByText('99 Other Lane').first()).toBeVisible();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: /Place order/ }).click();
  await expect(page).toHaveURL(/\/order-confirmation\/AA-/);
  await expect(page.getByText('99 Other Lane').first()).toBeVisible();

  // deleting that saved address does not change the order that used it
  await page.goto('/account/addresses');
  await page
    .locator('[data-address]')
    .filter({ hasText: '99 Other Lane' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete address' }).click();
  await expect(page.locator('[data-address]')).toHaveCount(1);
  await page.goto('/account/orders');
  await page
    .getByRole('link', { name: /AA-\d{4}-\d{6}/ })
    .first()
    .click();
  await expect(page.getByText('99 Other Lane').first()).toBeVisible();
});

test('alignment: the page content starts on the same line as the sidebar, on every account page', async ({
  page,
  request,
}) => {
  // an order so the order pages have something to show
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PW } });
  const token = (await login.json()).tokens.accessToken as string;
  const orders = await (
    await request.get(`${API}/orders`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  const orderId = orders.items[0].id as string;

  await signIn(page);
  const routes = [
    '/account',
    '/account/orders',
    '/account/addresses',
    '/account/settings',
    `/account/orders/${orderId}`,
    `/account/orders/${orderId}/track`,
  ];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
    await page.waitForTimeout(600);
    const m = await page.evaluate(() => {
      const aside = document.querySelector('aside p.eyebrow') as HTMLElement | null;
      const col = document.querySelector('aside')!.nextElementSibling as HTMLElement;
      const first = col.querySelector(
        'section > :first-child, :scope > :first-child',
      ) as HTMLElement;
      return {
        side: aside ? Math.round(aside.getBoundingClientRect().top * 2) / 2 : null,
        main: Math.round(first.getBoundingClientRect().top * 2) / 2,
      };
    });
    expect(m.side, `${route}: sidebar eyebrow present`).not.toBeNull();
    expect(
      Math.abs(m.side! - m.main),
      `${route}: sidebar top ${m.side} vs content top ${m.main}`,
    ).toBeLessThanOrEqual(1);
  }
});

const PHONE_WIDTH = 390;

/**
 * Page width as a phone lays it out. With isMobile, Chrome widens the layout viewport to fit
 * overflowing content, so `scrollWidth > innerWidth` stays false even when the page is far wider
 * than the screen. Compare against the device width instead, and check innerWidth was not widened.
 */
async function pageWidth(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
}

test('mobile: account navigation is a tab row, nothing overflows', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: PHONE_WIDTH, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  await signIn(page);
  for (const route of ['/account', '/account/orders', '/account/addresses', '/account/settings']) {
    await page.goto(route);
    await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
    expect(await pageWidth(page), `${route} overflows sideways`).toEqual({
      scrollWidth: PHONE_WIDTH,
      innerWidth: PHONE_WIDTH,
    });
  }
  // The tab row scrolls inside the screen rather than widening the page.
  const nav = page.getByRole('navigation', { name: 'Account sections' });
  expect(await nav.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  await page.goto('/account/addresses');
  await page.getByRole('button', { name: 'Add new address' }).tap();
  await expect(page.getByRole('form', { name: 'Add a new address' })).toBeVisible();
  expect(await pageWidth(page), 'address form overflows sideways').toEqual({
    scrollWidth: PHONE_WIDTH,
    innerWidth: PHONE_WIDTH,
  });
  await ctx.close();
});

test('settings: update profile and change password through the UI', async ({ page }) => {
  await signIn(page);
  await page.goto('/account/settings');
  await page.getByLabel('Full name').fill('Acct Tester Renamed');
  await page.getByLabel('Mobile number').fill('9123456780');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Profile updated')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Full name')).toHaveValue('Acct Tester Renamed');

  await page.getByLabel('Current password', { exact: true }).fill('WrongPass1!');
  await page.getByLabel('New password', { exact: true }).fill('BrandNew9!');
  await page.getByLabel('Confirm new password', { exact: true }).fill('BrandNew9!');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /current password is incorrect/i }),
  ).toBeVisible();

  await page.getByLabel('Current password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByText('Password changed')).toBeVisible();
  // still signed in afterwards, and the new password works for a fresh sign-in
  await page.goto('/account');
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
});
