import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

/** Parses TOTP_ENCRYPTION_KEY (base64 or 64 hex chars) into exactly 32 bytes, or null. */
export function parseKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const hex = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : null;
  const key = hex ?? Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

/**
 * The key that encrypts authenticator secrets. Production requires TOTP_ENCRYPTION_KEY (checked at
 * boot). Outside production a key derived from the JWT secret keeps local setups working; it is
 * never used when NODE_ENV=production.
 */
export function resolveKey(env: {
  TOTP_ENCRYPTION_KEY?: string;
  JWT_ACCESS_SECRET: string;
  NODE_ENV: string;
}): Buffer {
  const key = parseKey(env.TOTP_ENCRYPTION_KEY);
  if (key) return key;
  if (env.NODE_ENV === 'production') throw new Error('TOTP_ENCRYPTION_KEY is required in production');
  return createHash('sha256').update(`dev-totp-key:${env.JWT_ACCESS_SECRET}`).digest();
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}

export function decryptSecret(blob: string, key: Buffer): string {
  const [v, iv, tag, enc] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || !enc) throw new Error('Unsupported secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(enc, 'base64url')), decipher.final()]).toString('utf8');
}

export const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');

/** Keyed hash for recovery codes: a database leak alone cannot be used to test guesses offline. */
export const hashRecoveryCode = (code: string, key: Buffer): string =>
  createHmac('sha256', key).update(normalizeRecoveryCode(code)).digest('hex');

export const normalizeRecoveryCode = (code: string): string =>
  code.replace(/[\s-]/g, '').toUpperCase();

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

/** 10 single-use codes, 10 characters each (~50 bits), shown as XXXXX-XXXXX. */
export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const raw = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export const newToken = (): string => randomBytes(32).toString('base64url');
