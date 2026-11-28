import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ADMIN } from './global-setup';

/*
 * Admin product search and filters. The extra products are TEST FIXTURES written straight into
 * the throwaway aureva_e2e database (slug prefix "e2e-search-") and removed afterwards, so the
 * specs that run later see the usual one-product catalogue.
 */

test.describe.configure({ mode: 'serial' });

const PREFIX = 'e2e-search-';
const BULK = 60;

function prismaClient() {
  const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
  const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
  return new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL } } });
}

async function cleanup() {
  const prisma = prismaClient();
  try {
    await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.collection.deleteMany({ where: { slug: { startsWith: PREFIX } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  } finally {
    await prisma.$disconnect();
  }
}

test.beforeAll(async () => {
  await cleanup();
  const prisma = prismaClient();
  try {
    const kurtis = await prisma.category.create({
      data: { name: 'Kurtis', slug: `${PREFIX}kurtis` },
    });
    const festive = await prisma.collection.create({
      data: { name: 'Festive Edit', slug: `${PREFIX}festive` },
    });
    const image = (await prisma.productImage.findFirst({ where: { isPrimary: true } }))?.url;
    const piece = (
      name: string,
      slug: string,
      status: 'ACTIVE' | 'DRAFT',
      variants: { sku: string; color: string; size: string; qty: number }[],
      extra: object = {},
    ) =>
      prisma.product.create({
        data: {
          name,
          slug: `${PREFIX}${slug}`,
          status,
          basePrice: 249900,
          categoryId: kurtis.id,
          ...(image && { images: { create: { url: image, isPrimary: true } } }),
          variants: {
            create: variants.map((v) => ({
              sku: v.sku,
              color: v.color,
              size: v.size,
              inventory: { create: { quantity: v.qty } },
            })),
          },
          ...extra,
        },
      });
    await piece(
      'Gulmohar Kurta',
      'gulmohar',
      'ACTIVE',
      [
        { sku: 'AUR-GLM-IV-M', color: 'Ivory', size: 'M', qty: 6 },
        { sku: 'AUR-GLM-IV-XXL', color: 'Ivory', size: 'XXL', qty: 2 },
      ],
      { productCode: 'GLM', collections: { connect: { id: festive.id } } },
    );
    await piece('Saffron Anarkali', 'saffron', 'DRAFT', [
      { sku: 'AUR-SAF-OC-S', color: 'Ochre', size: 'S', qty: 0 },
    ]);
    for (let i = 0; i < BULK; i++) {
      await piece(
        `Atelier Piece ${String(i).padStart(2, '0')}`,
        `bulk-${i}`,
        i % 3 ? 'ACTIVE' : 'DRAFT',
        [{ sku: `AUR-BLK${i}-RS-L`, color: 'Rose', size: 'L', qty: i % 4 ? 3 + i : 0 }],
      );
    }
  } finally {
    await prisma.$disconnect();
  }
});

test.afterAll(cleanup);

async function signIn(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('product-table')).toBeVisible();
}

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search products' });
const rows = (page: Page) => page.getByTestId('product-table').locator('tbody tr');
const tab = (page: Page, name: RegExp) =>
  page.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name });

test('desktop: full-width search, live results, filters, empty state and editing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const total = BULK + 3; // fixtures + the seeded Test Dress
  await expect(page.getByText(`${total} products in the catalogue`)).toBeVisible();
  // Uses the dashboard width (the old list was an 18rem column).
  const table = (await page.getByTestId('product-table').boundingBox())!;
  const input = (await search(page).boundingBox())!;
  expect(table.width).toBeGreaterThan(1000);
  expect(input.width).toBeGreaterThan(900);
  await expect(search(page)).toHaveAttribute(
    'placeholder',
    'Search products, SKU, colour or size...',
  );
  await expect(tab(page, /^All Products/)).toContainText(String(total));
  await expect(page.getByText(`Showing 1–20 of ${total}`)).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-search-after-desktop.png', fullPage: true });

  // Pagination stays on the server.
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.getByText(`Showing 21–40 of ${total}`)).toBeVisible();

  // Search as you type, debounced: typing "gulmohar" sends one request, not eight.
  const requests: string[] = [];
  page.on('request', (r) => {
    if (/\/admin\/products\?/.test(r.url())) requests.push(r.url());
  });
  await search(page).pressSequentially('gulmohar', { delay: 40 });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Gulmohar Kurta');
  await expect(rows(page).first()).toContainText('Festive Edit');
  await expect(rows(page).first()).toContainText('Kurtis');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain('page=1'); // a new search starts on page 1

  // Partial SKU, colour and size, case-insensitive; Escape/clear icon empties the box.
  for (const [q, name] of [
    ['glm-iv', 'Gulmohar Kurta'],
    ['OCHRE', 'Saffron Anarkali'],
    ['xxl', 'Gulmohar Kurta'],
  ]) {
    await search(page).fill(q);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(name);
  }
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(page.getByText(`Showing 1–20 of ${total}`)).toBeVisible();

  // Combined: tab + advanced filters + search.
  await tab(page, /^Drafts/).click();
  await expect(tab(page, /^Drafts/)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog', { name: 'Filter products' });
  await panel.getByLabel('Category').selectOption({ label: 'Kurtis' });
  await panel.getByLabel('Colour').selectOption('Rose');
  await page.screenshot({ path: 'test-results/admin-search-filters.png' });
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Remove filter Colour: Rose' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('2');
  await expect(page.getByText(`Showing 1–20 of ${BULK / 3}`)).toBeVisible(); // draft roses
  await search(page).fill('piece 0');
  // "piece" AND "0" (name or SKU): pieces 00, 03, 06, 09 and 30
  await expect(rows(page)).toHaveCount(5);
  for (const r of await rows(page).all()) await expect(r).toContainText('Draft');

  // Empty results, then one click back to everything.
  await search(page).fill('zz-no-such-piece');
  await expect(page.getByText('No products found')).toBeVisible();
  await expect(
    page.getByText(/Nothing matches “zz-no-such-piece” with these filters/),
  ).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-search-empty.png' });
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(tab(page, /^All Products/)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(`Showing 1–20 of ${total}`)).toBeVisible();

  // Out of stock tab: fully sold-out pieces only.
  await tab(page, /^Out of Stock/).click();
  await expect(rows(page).first()).toContainText('Out of stock');

  // Editing opens the unchanged editor; coming back keeps the search.
  await tab(page, /^All Products/).click();
  await search(page).fill('gulmohar');
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit Gulmohar Kurta' }).click();
  await expect(page.getByRole('button', { name: '← All products' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await page.getByRole('button', { name: '← All products' }).click();
  await expect(search(page)).toHaveValue('gulmohar');
  await expect(rows(page)).toHaveCount(1);
});

test('mobile: product cards, no horizontal scrolling, filters fit the screen', async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await page.goto('/admin');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const cards = page.getByTestId('product-cards');
  await expect(cards.locator('li').first()).toBeVisible();
  await expect(page.getByTestId('product-table')).toBeHidden();
  await search(page).fill('gulmohar');
  await expect(cards.locator('li')).toHaveCount(1);
  await expect(cards.locator('li').first()).toContainText('Gulmohar Kurta');
  await expect(cards.getByRole('button', { name: 'Edit Gulmohar Kurta' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'test-results/admin-search-after-mobile.png', fullPage: true });
  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog', { name: 'Filter products' });
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'test-results/admin-search-filters-mobile.png' });
  await page.close();
});
