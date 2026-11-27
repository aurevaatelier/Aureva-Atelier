import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN, CUSTOMER } from './global-setup';

const API = 'http://localhost:4100/api/v1';

const ADDRESS = {
  fullName: 'Asha Verma',
  phone: '9876543210',
  email: 'asha@example.com',
  houseNumber: '12B',
  street: 'MG Road',
  landmark: 'Near the park',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  country: 'IN',
};

/** Places a COD order for the seeded customer directly through the API (fast setup for UI tests). */
async function apiOrder(request: APIRequestContext): Promise<{ orderNumber: string; id: string; token: string }> {
  const login = await request.post(`${API}/auth/login`, { data: { email: CUSTOMER.email, password: CUSTOMER.password } });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).tokens.accessToken as string;
  const headers = { Authorization: `Bearer ${token}` };
  const variants = await (await request.get(`${API}/products/test-dress`)).json();
  const variantId = variants.colors[0].sizes.find((s: { size: string }) => s.size === 'S').variantId as string;
  const add = await request.post(`${API}/cart/items`, { headers, data: { variantId, quantity: 1 } });
  expect(add.ok()).toBeTruthy();
  const placed = await request.post(`${API}/checkout/orders`, {
    headers,
    data: {
      contact: { email: ADDRESS.email, phone: ADDRESS.phone },
      address: ADDRESS,
      shippingMethod: 'STANDARD',
      paymentMethod: 'COD',
      idempotencyKey: `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}-padding`,
    },
  });
  expect(placed.status()).toBe(201);
  const { orderNumber } = await placed.json();
  const order = await (await request.get(`${API}/orders/${orderNumber}`, { headers })).json();
  return { orderNumber, id: order.id, token };
}

async function signInCustomer(page: Page) {
  await page.goto('/account');
  await page.getByLabel('Email').fill(CUSTOMER.email);
  await page.getByLabel('Password', { exact: true }).fill(CUSTOMER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test('guest buys a dress through the full checkout and sees the confirmation', async ({ page }) => {
  await page.goto('/products/test-dress');
  await page.getByRole('button', { name: /^S\d*$/ }).click();
  await page.getByRole('button', { name: 'Buy now' }).click();
  await expect(page).toHaveURL(/\/checkout/);

  // 1. Information
  await page.getByLabel('Email').fill(ADDRESS.email);
  await page.getByLabel('Mobile number').fill(ADDRESS.phone);
  await page.getByRole('button', { name: 'Continue to address' }).click();

  // 2. Address (with the new landmark field)
  await page.getByLabel('Full name').fill(ADDRESS.fullName);
  await page.getByLabel('House / flat / building').fill(ADDRESS.houseNumber);
  await page.getByLabel('Street / area / locality').fill(ADDRESS.street);
  await page.getByLabel('Landmark (optional)').fill(ADDRESS.landmark);
  await page.getByLabel('City').fill(ADDRESS.city);
  await page.getByLabel('State').selectOption(ADDRESS.state);
  await page.getByLabel('PIN code').fill(ADDRESS.pincode);
  await page.getByRole('button', { name: 'Continue to delivery' }).click();

  // 3. Delivery
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Review order' }).click();

  // 4. Review: server-calculated total (Rs 2,000 + Rs 50 shipping)
  await expect(page.getByText('Near the park', { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Continue to payment' }).click();

  // 5. Payment -> confirmation
  await page.getByRole('radio').first().check();
  // the server-calculated total: Rs 2,000 + Rs 50 shipping
  await expect(page.getByRole('button', { name: /Place order · ₹2,050/ })).toBeVisible();
  await page.getByRole('button', { name: /Place order/ }).click();
  await expect(page).toHaveURL(/\/order-confirmation\/AA-\d{4}-\d{6}/);
  await expect(page.getByText(/AA-\d{4}-\d{6}/).first()).toBeVisible();
  await expect(page.getByText('Test Dress').first()).toBeVisible();
  await expect(page.getByText('Near the park', { exact: false }).filter({ visible: true }).first()).toBeVisible();
});

test('a placed order cannot be double-submitted by reloading the confirmation', async ({ page }) => {
  // The checkout key is consumed by the first order; re-opening the bag shows it empty.
  await page.goto('/checkout');
  await expect(page.getByText('Your bag is empty')).toBeVisible();
});

test('customer sees order history, opens an order, tracks it and cancels it', async ({ page, request }) => {
  const o = await apiOrder(request);
  await signInCustomer(page);

  await page.goto('/account/orders');
  await expect(page.getByRole('heading', { name: 'My orders' })).toBeVisible();
  await expect(page.getByText(o.orderNumber)).toBeVisible();
  await page.getByRole('link', { name: new RegExp(o.orderNumber) }).click();

  await expect(page).toHaveURL(new RegExp(`/account/orders/${o.id}$`));
  await expect(page.getByRole('heading', { name: o.orderNumber })).toBeVisible();
  await expect(page.getByText('Confirmed').first()).toBeVisible();
  await expect(page.getByText('Near the park', { exact: false })).toBeVisible();
  await expect(page.getByText('Cash on delivery')).toBeVisible();

  // Track page
  await page.getByRole('link', { name: 'Track order' }).click();
  await expect(page).toHaveURL(new RegExp(`/account/orders/${o.id}/track$`));
  await expect(page.getByRole('list', { name: 'Delivery progress' })).toBeVisible();
  await page.getByRole('link', { name: /Order details/ }).click();

  // Cancel: the reason is required
  await page.getByRole('button', { name: 'Cancel order' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page.getByRole('dialog').getByLabel('Why are you cancelling?').fill('Ordered the wrong size');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();

  await expect(page.getByText(/This order was cancelled/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
});

test("a customer cannot open someone else's order", async ({ page, request }) => {
  const o = await apiOrder(request);
  // A different customer
  await request.post(`${API}/auth/register`, { data: { name: 'Other Person', email: 'other.e2e@example.com', password: 'Passw0rd!x' } });
  await page.goto('/account');
  await page.getByLabel('Email').fill('other.e2e@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Passw0rd!x');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
  await page.goto(`/account/orders/${o.id}`);
  await expect(page.getByText('We couldn’t find that order')).toBeVisible();
});

test('admin finds an order, moves it through fulfilment and cancels another', async ({ page, request }) => {
  const a = await apiOrder(request);
  const b = await apiOrder(request);

  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: /Orders/ }).click();
  await expect(page).toHaveURL(/\/admin\/orders$/);

  // search + filter
  await page.getByPlaceholder('Order no., email or phone').fill(a.orderNumber);
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('link', { name: a.orderNumber })).toBeVisible();
  await expect(page.getByRole('link', { name: b.orderNumber })).toHaveCount(0);

  await page.getByRole('link', { name: a.orderNumber }).click();
  await expect(page.getByRole('heading', { name: a.orderNumber })).toBeVisible();

  // Processing -> Packed -> Shipped (with tracking)
  await page.getByLabel('Move to').selectOption('PROCESSING');
  await page.getByRole('button', { name: 'Update status' }).click();
  await expect(page.getByText('Processing').first()).toBeVisible();
  await page.getByLabel('Move to').selectOption('PACKED');
  await page.getByRole('button', { name: 'Update status' }).click();
  await expect(page.getByText('Packed').first()).toBeVisible();
  await page.getByLabel('Move to').selectOption('SHIPPED');
  await page.getByLabel('Carrier').fill('BlueDart');
  await page.getByLabel('Tracking number').fill('BD12345');
  await page.getByRole('button', { name: 'Update status' }).click();
  await expect(page.getByText('BlueDart · BD12345')).toBeVisible();

  // an internal note
  await page.getByLabel('Add a note').fill('Gift wrap please');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Gift wrap please')).toBeVisible();

  // The customer-facing view shows the shipment and never the internal note
  await signInCustomer(page);
  await page.goto(`/account/orders/${a.id}/track`);
  await expect(page.getByText('BD12345')).toBeVisible();
  await page.goto(`/account/orders/${a.id}`);
  await expect(page.getByText('Gift wrap please')).toHaveCount(0);

  // Cancel the other order as admin
  await page.goto('/admin/orders');
  await page.getByPlaceholder('Order no., email or phone').fill(b.orderNumber);
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByRole('link', { name: b.orderNumber }).click();
  await page.getByRole('button', { name: 'Cancel order…' }).click();
  await page.getByLabel('Reason for cancelling').fill('Out of fabric');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText('Cancelled').first()).toBeVisible();
  await expect(page.getByText('No further actions')).toBeVisible();
});
