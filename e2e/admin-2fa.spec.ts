import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ADMIN, signInAdmin, totp } from './admin-helpers';

const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
const bcrypt = apiRequire('bcryptjs') as typeof import('bcryptjs');
const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');

const NEWBIE = { email: 'e2e.newadmin@example.com', password: 'Fresh#Admin2026pw' };

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });
  await prisma.adminUser.deleteMany({ where: { email: NEWBIE.email } });
  await prisma.$disconnect();
});

test('the legacy customer-style admin endpoint and demo login are gone', async ({ request }) => {
  const res = await request.post('http://localhost:4100/api/v1/auth/admin/login', {
    data: { email: ADMIN.email, password: ADMIN.password },
  });
  expect(res.status()).toBeGreaterThanOrEqual(400);
});

test('unauthenticated /admin redirects to the dedicated login page', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-auth-1-login.png', fullPage: true });
});

test('a wrong password shows one generic error', async ({ page }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill('Wrong-password-1!');
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(/invalid|incorrect/i);
});

test('a wrong authenticator code is rejected, the right one signs in', async ({ page }) => {
  const { freeTotpStep } = await import('./admin-helpers');
  await freeTotpStep();
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await page.getByLabel('Authenticator code').fill('000000');
  await page.getByRole('button', { name: /verify|sign in|continue/i }).click();
  await expect(page.locator('p[role="alert"]')).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-auth-2-verify.png', fullPage: true });
  await page.getByLabel('Authenticator code').fill(totp());
  await page.getByRole('button', { name: /verify|sign in|continue/i }).click();
  await expect(page).not.toHaveURL(/\/admin\/login/);
});

test('a new administrator must enrol an authenticator before the dashboard opens', async ({ page }) => {
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });
  await prisma.adminUser.create({
    data: { email: NEWBIE.email, name: 'New Admin', role: 'PRODUCT_ADMIN', passwordHash: await bcrypt.hash(NEWBIE.password, 4) },
  });
  await prisma.$disconnect();

  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(NEWBIE.email);
  await page.getByLabel('Password', { exact: true }).fill(NEWBIE.password);
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-factor authentication' })).toBeVisible();
  await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
  const key = ((await page.getByTestId('manual-key').textContent()) ?? '').replace(/\s+/g, '');
  await page.screenshot({ path: 'test-results/admin-auth-3-enrolment.png', fullPage: true });

  await page.getByLabel('6-digit code').fill(totp(key));
  await page.getByRole('button', { name: /Verify and turn on/ }).click();
  await expect(page.getByTestId('recovery-codes').locator('li')).toHaveCount(10);
  await page.screenshot({ path: 'test-results/admin-auth-4-recovery-codes.png', fullPage: true });
  await page.getByLabel('I have saved my recovery codes.').check();
  await page.getByRole('button').filter({ hasText: /continue|dashboard|done/i }).last().click();
  await expect(page).not.toHaveURL(/\/admin\/login/);
  // PRODUCT_ADMIN must not see administrator management
  await page.goto('/admin/administrators');
  await expect(page.getByText(/not allowed|do not have permission|access/i).first()).toBeVisible();
});

test('a super admin sees the administrators page', async ({ page }) => {
  await signInAdmin(page);
  await page.goto('/admin/administrators');
  await expect(page.getByRole('heading', { name: 'Administrators', level: 1 })).toBeVisible();
  await expect(page.getByText(NEWBIE.email)).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-auth-5-administrators.png', fullPage: true });
  await page.goto('/admin/security');
  await expect(page.getByRole('heading', { name: 'Active sessions' }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/admin-auth-6-security.png', fullPage: true });
  await page.goto('/admin/audit');
  await expect(page.getByRole('heading', { name: 'Security audit log' }).first()).toBeVisible();
});
