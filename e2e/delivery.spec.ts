import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const db = () => new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });

async function setRules(rules: { codEnabled?: boolean; blockedPinPrefixes?: string[] } | null) {
  const prisma = db();
  await prisma.deliverySettings.deleteMany();
  if (rules) await prisma.deliverySettings.create({ data: { id: 'default', ...rules } });
  await prisma.$disconnect();
}

async function fillToAddress(page: Page) {
  await page.goto('/products/test-dress');
  await page.getByRole('button', { name: /^S\d*$/ }).click();
  await page.getByRole('button', { name: 'Buy now' }).click();
  await page.getByLabel('Email').fill('asha@example.com');
  await page.getByLabel('Mobile number').fill('9876543210');
  await page.getByRole('button', { name: 'Continue to address' }).click();
  await page.getByLabel('Full name').fill('Asha Verma');
  await page.getByLabel('House / flat / building').fill('12B');
  await page.getByLabel('Street / area / locality').fill('MG Road');
  await page.getByLabel('City').fill('Lucknow');
  await page.getByLabel('State').selectOption('Uttar Pradesh');
  await page.getByLabel('PIN code').fill('226001');
  await page.getByRole('button', { name: 'Continue to delivery' }).click();
}

test.describe.configure({ mode: 'serial' });
test.afterAll(() => setRules(null));

test('a PIN code that is not served stops checkout at the address step', async ({ page }) => {
  await setRules({ blockedPinPrefixes: ['226'] });
  await fillToAddress(page);
  await expect(page.getByText('we cannot deliver to this PIN code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review order' })).toHaveCount(0);
});

test('with Cash on Delivery switched off the order cannot be placed', async ({ page }) => {
  await setRules({ codEnabled: false });
  await fillToAddress(page);
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Review order' }).click();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByText('Cash on delivery is paused')).toBeVisible();
  await expect(page.getByRole('button', { name: /Place order/ })).toBeDisabled();
});
