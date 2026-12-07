import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ADMIN, ADMIN_TOTP_SECRET, encryptTotpSecret, totp } from './admin-helpers';

const apiDir = join(__dirname, '..', 'apps', 'api');
const apiRequire = createRequire(join(apiDir, 'package.json'));
const bcrypt = apiRequire('bcryptjs') as typeof import('bcryptjs');
const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
const API = 'http://localhost:4100/api/v1';

const OWNER = { name: 'Owner Test', email: 'owner.setup@example.com', password: 'Own3r#Setup-2026!' };
test.describe.configure({ mode: 'serial' });

const db = () => new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });
const runSetup = (lines: string[]) =>
  spawnSync('npx', ['ts-node', 'scripts/create-super-admin.ts'], {
    cwd: apiDir,
    input: lines.join('\n') + '\n',
    encoding: 'utf8',
    shell: true,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: process.env.E2E_DATABASE_URL },
  });

let secret = '';
let recovery: string[] = [];

test.beforeAll(async () => {
  // Simulate a fresh install: no administrators (isolated e2e database only).
  const prisma = db();
  await prisma.adminUser.deleteMany({});
  await prisma.$disconnect();
});

test.afterAll(async () => {
  const prisma = db();
  await prisma.adminUser.deleteMany({});
  await prisma.adminUser.create({
    data: {
      email: ADMIN.email, name: 'E2E Admin', role: 'SUPER_ADMIN',
      passwordHash: await bcrypt.hash(ADMIN.password, 4),
      totpSecretEnc: encryptTotpSecret(ADMIN_TOTP_SECRET), totpEnabledAt: new Date(),
    },
  });
  await prisma.$disconnect();
});

test('admin:setup creates the Super Admin without ever printing the password', () => {
  const bad = runSetup([new URL(process.env.E2E_DATABASE_URL!).host, OWNER.name, OWNER.email, 'weak', 'weak']);
  expect(bad.stdout + bad.stderr).not.toContain('Super Admin created');
  const mismatch = runSetup([new URL(process.env.E2E_DATABASE_URL!).host, OWNER.name, OWNER.email, OWNER.password, OWNER.password + 'x']);
  expect(mismatch.stdout + mismatch.stderr).toContain('do not match');

  const ok = runSetup([new URL(process.env.E2E_DATABASE_URL!).host, OWNER.name, OWNER.email, OWNER.password, OWNER.password]);
  const out = ok.stdout + ok.stderr;
  expect(out).toContain('Super Admin created');
  expect(out).toContain('/admin/login');
  expect(out).not.toContain(OWNER.password);
});

test('the account is stored hashed, as Super Admin, with no 2FA yet', async () => {
  const prisma = db();
  const row = await prisma.adminUser.findUniqueOrThrow({ where: { email: OWNER.email } });
  await prisma.$disconnect();
  expect(row.role).toBe('SUPER_ADMIN');
  expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
  expect(row.passwordHash).not.toContain(OWNER.password);
  expect(row.totpEnabledAt).toBeNull();
});

test('a second run cannot create a duplicate administrator', () => {
  const again = runSetup([new URL(process.env.E2E_DATABASE_URL!).host, OWNER.name, OWNER.email, OWNER.password, OWNER.password]);
  expect(again.stdout + again.stderr).toContain('already an administrator');
});

test('wrong password is rejected with a generic message; customers cannot use admin APIs', async ({ page, request }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill('Not-the-password-1!');
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Invalid email or password');
  await page.getByLabel('Email').fill('nobody@example.com');
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText('Invalid email or password');

  const customer = await request.post(`${API}/auth/login`, { data: { email: 'e2e.customer@example.com', password: 'Passw0rd!x' } });
  const token = (await customer.json()).tokens?.accessToken ?? (await customer.json()).accessToken;
  expect(token).toBeTruthy();
  for (const path of ['/admin/products', '/admin/orders', '/admin/administrators', '/admin/audit-logs']) {
    const res = await request.get(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    expect([401, 403]).toContain(res.status());
  }
  expect((await request.get(`${API}/admin/orders`)).status()).toBe(401);
});

test('first login: QR code, authenticator code, recovery codes, dashboard', async ({ page }) => {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-factor authentication' })).toBeVisible();
  await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
  secret = ((await page.getByTestId('manual-key').textContent()) ?? '').replace(/\s+/g, '');
  await page.screenshot({ path: 'test-results/first-login-1-qr.png', fullPage: true });

  // Not signed in yet: the dashboard must stay closed.
  const early = await page.request.get(`${API}/admin-auth/me`);
  expect(early.status()).toBe(401);

  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: /Verify and turn on/ }).click();
  await expect(page.locator('p[role="alert"]')).toBeVisible();

  await page.getByLabel('6-digit code').fill(totp(secret));
  await page.getByRole('button', { name: /Verify and turn on/ }).click();
  const items = page.getByTestId('recovery-codes').locator('li');
  await expect(items).toHaveCount(10);
  recovery = await items.allTextContents();
  await page.screenshot({ path: 'test-results/first-login-2-recovery.png', fullPage: true });
  await page.getByLabel('I have saved my recovery codes.').check();
  await page.getByRole('button', { name: /continue|dashboard|done|open/i }).last().click();
  await expect(page.getByRole('link', { name: 'Administrators' })).toBeVisible();
  await page.screenshot({ path: 'test-results/first-login-3-dashboard.png', fullPage: true });
});

test('logout, then sign in again with password + authenticator code', async ({ page }) => {
  const prisma = db();
  await prisma.adminUser.update({ where: { email: OWNER.email }, data: { totpLastStep: null } });
  await prisma.$disconnect();
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await expect(page.getByLabel('Authenticator code')).toBeVisible();
  await page.screenshot({ path: 'test-results/first-login-4-verify.png', fullPage: true });
  await page.getByLabel('Authenticator code').fill(totp(secret));
  await page.getByRole('button', { name: /verify|sign in|continue/i }).click();
  await expect(page.getByRole('link', { name: 'Administrators' })).toBeVisible();

  await page.getByRole('button', { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/admin\/login/);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/);
});

test('a recovery code works once and only once', async ({ page }) => {
  const signInWithRecovery = async () => {
    await page.goto('/admin/login');
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
    await page.getByRole('button', { name: /sign in|continue/i }).click();
    await page.getByRole('button', { name: /recovery code/i }).click();
    await page.getByLabel('Recovery code').fill(recovery[0]);
    await page.getByRole('button', { name: /verify|sign in|continue/i }).click();
  };
  await signInWithRecovery();
  await expect(page.getByRole('link', { name: 'Administrators' })).toBeVisible();
  await page.getByRole('button', { name: /sign out/i }).click();
  await signInWithRecovery();
  await expect(page.locator('p[role="alert"]')).toBeVisible();
});
