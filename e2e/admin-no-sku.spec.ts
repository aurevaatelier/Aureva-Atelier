import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

const SLUG = 'noor-plain-dress';

// The product is throwaway: remove it so other specs' catalogue totals are unaffected.
test.afterAll(async () => {
  const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
  const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL } } });
  try {
    const ids = (await prisma.productVariant.findMany({ where: { product: { slug: SLUG } }, select: { id: true } })).map((v) => v.id);
    await prisma.inventoryTransaction.deleteMany({ where: { variantId: { in: ids } } });
    await prisma.inventory.deleteMany({ where: { variantId: { in: ids } } });
    await prisma.productVariant.deleteMany({ where: { id: { in: ids } } });
    await prisma.product.deleteMany({ where: { slug: SLUG } });
  } finally {
    await prisma.$disconnect();
  }
});

test('admin creates a product and variants without any SKU field', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'New product' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Noor Plain Dress');
  await expect(page.getByLabel('Product code')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create draft' }).click();

  const builder = page.getByRole('region', { name: 'Bulk variant generation' });
  await expect(builder).toBeVisible();
  await expect(builder.getByLabel('Price for Powder Blue S')).toBeVisible();
  await expect(builder.getByLabel('Stock for Powder Blue M')).toBeVisible();
  await builder.getByLabel('Stock for Powder Blue S').fill('10');
  await builder.getByLabel('Stock for Powder Blue M').fill('15');
  await page.screenshot({ path: 'test-results/admin-no-sku-builder.png', fullPage: true });
  await builder.getByRole('button', { name: /^Create \d+ variants$/ }).click();

  // Nothing on the editor mentions an SKU or product/colour code.
  await expect(page.getByLabel('Stock for S').first()).toBeVisible();
  await expect(page.getByText(/sku/i)).toHaveCount(0);
  await expect(page.getByLabel(/sku/i)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/admin-no-sku-editor.png', fullPage: true });
});
