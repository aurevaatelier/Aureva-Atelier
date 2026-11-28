import { expect, test } from '@playwright/test';
import { ADMIN } from './global-setup';

test('admin previews automatic SKUs for a bulk colour and size selection', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'New product' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Noor Preview Dress');
  await expect(page.getByLabel('Product code', { exact: true })).toHaveValue('NOOR');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const builder = page.getByRole('region', { name: 'Bulk variant generation' });
  await expect(builder.getByLabel('SKU for Powder Blue S')).toHaveValue('AUR-NOOR-PB-S');
  await expect(builder.getByLabel('SKU for Powder Blue M')).toHaveValue('AUR-NOOR-PB-M');
  await expect(builder.getByLabel('SKU for Powder Blue L')).toHaveValue('AUR-NOOR-PB-L');
  await page.screenshot({ path: 'test-results/admin-sku-preview.png', fullPage: true });
  await builder.getByLabel('SKU mode for Powder Blue S').selectOption('CUSTOM');
  await builder.getByLabel('SKU for Powder Blue S').fill('CUSTOM-NOOR-S');
  await builder.getByLabel('Price for Powder Blue S').fill('2499');
  await expect(builder.getByLabel('SKU for Powder Blue S')).toHaveValue('CUSTOM-NOOR-S');
  await page.screenshot({ path: 'test-results/admin-custom-sku.png', fullPage: true });
});
