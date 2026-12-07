import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));

export const ADMIN = { email: 'e2e.admin@example.com', password: 'AdminPass1!' };
/** Test-only authenticator secret (base32). Never used outside the _e2e database. */
export const ADMIN_TOTP_SECRET = 'KRSXG5CTMVRXEZLUKN2XAZLSKRSXG5CT';
const JWT_ACCESS_SECRET = 'e2e-access-secret-e2e-access-secret-0123456';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(s: string): Buffer {
  let bits = '';
  for (const c of s.replace(/=+$/, '')) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s). */
export function totp(secret = ADMIN_TOTP_SECRET, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** Same format and (non-production) key derivation as apps/api/src/admin-auth/admin-crypto.ts. */
export function encryptTotpSecret(plain: string): string {
  const key = createHash('sha256').update(`dev-totp-key:${JWT_ACCESS_SECRET}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

/** A code is single-use per 30 s step, so allow the next sign-in to reuse the current one. */
export async function freeTotpStep(email = ADMIN.email): Promise<void> {
  const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.E2E_DATABASE_URL! } } });
  try {
    await prisma.adminUser.update({ where: { email }, data: { totpLastStep: null } });
  } finally {
    await prisma.$disconnect();
  }
}

/** Real browser sign-in: password, then the authenticator code. Lands on the dashboard. */
export async function signInAdmin(page: Page, creds = ADMIN, secret = ADMIN_TOTP_SECRET): Promise<void> {
  await freeTotpStep(creds.email);
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(creds.email);
  await page.getByLabel('Password', { exact: true }).fill(creds.password);
  await page.getByRole('button', { name: /sign in|continue/i }).click();
  await page.getByLabel('Authenticator code').fill(totp(secret));
  await page.getByRole('button', { name: /verify|sign in|continue/i }).click();
  await expect(page).toHaveURL(/\/admin(\/?$|\/(?!login))/);
}

/** API sign-in for specs that talk to the backend directly. Returns the access token. */
export async function adminApiToken(request: APIRequestContext, api: string, creds = ADMIN, secret = ADMIN_TOTP_SECRET): Promise<string> {
  await freeTotpStep(creds.email);
  const login = await request.post(`${api}/admin-auth/login`, { data: { email: creds.email, password: creds.password } });
  expect(login.status()).toBe(200);
  const { challengeToken } = await login.json();
  const verify = await request.post(`${api}/admin-auth/2fa/verify`, { data: { challengeToken, code: totp(secret) } });
  expect(verify.status()).toBe(200);
  return (await verify.json()).accessToken as string;
}
