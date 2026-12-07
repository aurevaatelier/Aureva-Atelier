import { randomBytes } from 'node:crypto';
import type { ErrorEvent } from '@sentry/node';
import { assertImageUpload } from '../src/admin/image-storage.service';
import { scrubQuery, scrubUrl } from '../src/common/redact';
import { productionProblems, validateEnv } from '../src/config/env';
import { withPoolSettings } from '../src/prisma/prisma.service';
import { scrubEvent } from '../src/instrument';

const strong = () => randomBytes(48).toString('base64url'); // 64 chars

const prodEnv = (over: Record<string, string | undefined> = {}) => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@db.internal:5432/aureva?sslmode=require',
  JWT_ACCESS_SECRET: strong(),
  JWT_REFRESH_SECRET: strong(),
  TOTP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  CORS_ORIGINS: 'https://shop.example-host.app',
  APP_URL: 'https://shop.example-host.app',
  LOG_LEVEL: 'info',
  ...over,
});

describe('production configuration rules', () => {
  const saved = process.env.RATE_LIMIT_OVERRIDE;
  beforeAll(() => delete process.env.RATE_LIMIT_OVERRIDE);
  afterAll(() => {
    if (saved !== undefined) process.env.RATE_LIMIT_OVERRIDE = saved;
  });

  it('requires a dedicated 32-byte TOTP_ENCRYPTION_KEY in production', () => {
    expect(() => validateEnv(prodEnv({ TOTP_ENCRYPTION_KEY: undefined }))).toThrow(/TOTP_ENCRYPTION_KEY/);
    expect(() => validateEnv(prodEnv({ TOTP_ENCRYPTION_KEY: 'too-short' }))).toThrow(/TOTP_ENCRYPTION_KEY/);
    expect(() => validateEnv(prodEnv({ ADMIN_COOKIE_SECURE: 'false' }))).toThrow(/ADMIN_COOKIE_SECURE/);
  });

  it('accepts a correctly configured production environment', () => {
    expect(() => validateEnv(prodEnv())).not.toThrow();
  });

  it.each([
    ['short secret', { JWT_ACCESS_SECRET: 'a'.repeat(40) }, /at least 64/],
    ['template secret', { JWT_ACCESS_SECRET: `change-me-${strong()}` }, /placeholder/],
    ['test fixture secret', { JWT_REFRESH_SECRET: `e2e-${strong()}` }, /placeholder/],
    ['low-entropy secret', { JWT_ACCESS_SECRET: 'ab'.repeat(40) }, /not random enough/],
    ['wildcard CORS', { CORS_ORIGINS: '*' }, /wildcards/],
    ['plain-http CORS', { CORS_ORIGINS: 'http://shop.example-host.app' }, /https/],
    ['localhost APP_URL', { APP_URL: 'http://localhost:3000' }, /APP_URL/],
    ['TLS disabled', { DATABASE_URL: 'postgresql://u:p@h:5432/d?sslmode=disable' }, /TLS/],
    ['debug logging', { LOG_LEVEL: 'debug' }, /LOG_LEVEL/],
  ])('rejects %s', (_name, over, why) => {
    expect(() => validateEnv(prodEnv(over))).toThrow(why);
  });

  it('rejects identical access and refresh secrets', () => {
    const s = strong();
    expect(() => validateEnv(prodEnv({ JWT_ACCESS_SECRET: s, JWT_REFRESH_SECRET: s }))).toThrow(
      /must be different/,
    );
  });

  it('never echoes secret values in the error', () => {
    const secret = `change-me-${strong()}`;
    try {
      validateEnv(prodEnv({ JWT_ACCESS_SECRET: secret }));
      throw new Error('expected to throw');
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
    }
  });

  it('rejects the test-only rate-limit override in production', () => {
    process.env.RATE_LIMIT_OVERRIDE = '1000';
    try {
      expect(productionProblems(validateEnv({ ...prodEnv(), NODE_ENV: 'development' }))).toContain(
        'RATE_LIMIT_OVERRIDE is a test-only setting and must not be set',
      );
    } finally {
      delete process.env.RATE_LIMIT_OVERRIDE;
    }
  });

  it('uses the platform PORT when API_PORT is not set', () => {
    expect(validateEnv({ ...prodEnv(), PORT: '10000' }).API_PORT).toBe(10000);
    expect(validateEnv({ ...prodEnv(), PORT: '10000', API_PORT: '4000' }).API_PORT).toBe(4000);
  });

  it('accepts the singular CORS_ORIGIN alias and trims a comma-separated allow-list', () => {
    const env = validateEnv({
      ...prodEnv(),
      CORS_ORIGINS: undefined,
      CORS_ORIGIN: ' https://shop.example-host.app , https://admin.example-host.app  ',
    });
    expect(env.CORS_ORIGINS).toBe(
      'https://shop.example-host.app,https://admin.example-host.app',
    );
  });

  it('rejects conflicting CORS variable spellings', () => {
    expect(() =>
      validateEnv({
        ...prodEnv(),
        CORS_ORIGIN: 'https://other.example-host.app',
      }),
    ).toThrow(/conflicting origin lists/);
  });

  it.each([
    ['wildcard subdomain', 'https://*.trycloudflare.com'],
    ['path suffix', 'https://shop.example-host.app/path'],
    ['empty allow-list', '  , '],
  ])('rejects an invalid CORS origin list (%s)', (_name, origins) => {
    expect(() => validateEnv({ ...prodEnv(), CORS_ORIGINS: origins })).toThrow(/CORS/);
  });

  it('defaults to checkout enabled and no trusted proxies', () => {
    const env = validateEnv(prodEnv());
    expect(env.CHECKOUT_ENABLED).toBe('true');
    expect(env.TRUST_PROXY_HOPS).toBe(0);
  });
});

describe('redaction', () => {
  it('filters credential and personal query parameters, keeps the rest', () => {
    expect(scrubUrl('/api/v1/orders/AA-2026-000001?token=abc123&x=1')).toBe(
      '/api/v1/orders/AA-2026-000001?token=[Filtered]&x=1',
    );
    expect(scrubUrl('/p?email=a%40b.c&phone=9876543210&q=kurti')).toBe(
      '/p?email=[Filtered]&phone=[Filtered]&q=kurti',
    );
    expect(scrubUrl('/no-query')).toBe('/no-query');
    expect(scrubQuery({ token: 't', page: '2' })).toEqual({ token: '[Filtered]', page: '2' });
  });

  it('strips bodies, cookies, auth headers and tokens from monitoring events', () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        url: 'https://api.example-host.app/api/v1/orders/X?token=secret-token',
        data: { password: 'Passw0rd!x', address: '12 MG Road' },
        cookies: { sid: 'abc' },
        headers: { Authorization: 'Bearer eyJ...', 'X-Cart-Token': 'cart', Accept: 'json' },
        query_string: 'token=secret-token&page=1',
      },
      user: { id: 'u1', email: 'asha@example.com', ip_address: '1.2.3.4' },
    } as ErrorEvent);
    const json = JSON.stringify(event);
    for (const leaked of [
      'Passw0rd',
      'MG Road',
      'secret-token',
      'eyJ',
      'asha@',
      '1.2.3.4',
      'abc',
    ]) {
      expect(json).not.toContain(leaked);
    }
    expect(event.request?.headers?.Accept).toBe('json');
    expect(event.user).toEqual({ id: 'u1' });
  });
});

describe('image upload validation', () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32),
  ]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
  const file = (buffer: Buffer, mimetype: string) => ({ buffer, mimetype, size: buffer.length });

  it('accepts real images whose declared type matches their bytes', () => {
    expect(() => assertImageUpload(file(png, 'image/png'))).not.toThrow();
    expect(() => assertImageUpload(file(jpeg, 'image/jpeg'))).not.toThrow();
  });

  it.each([
    ['HTML disguised as PNG', html, 'image/png'],
    ['SVG (script-capable)', svg, 'image/svg+xml'],
    ['SVG disguised as PNG', svg, 'image/png'],
    ['PNG bytes declared as JPEG', png, 'image/jpeg'],
    ['PNG bytes declared as HTML', png, 'text/html'],
  ])('rejects %s', (_n, buffer, mimetype) => {
    expect(() => assertImageUpload(file(buffer, mimetype))).toThrow(/PNG, JPEG or WebP/);
  });

  it('rejects files over the size limit', () => {
    expect(() =>
      assertImageUpload({ buffer: png, mimetype: 'image/png', size: 13 * 1024 * 1024 }),
    ).toThrow(/12 MB/);
  });
});

describe('database pool settings', () => {
  const base = 'postgresql://u:p@db.internal:5432/aureva?sslmode=require';

  it('adds the pool size and timeout when configured', () => {
    const url = new URL(
      withPoolSettings(base, { DATABASE_CONNECTION_LIMIT: '5', DATABASE_POOL_TIMEOUT: '20' })!,
    );
    expect(url.searchParams.get('connection_limit')).toBe('5');
    expect(url.searchParams.get('pool_timeout')).toBe('20');
    expect(url.searchParams.get('sslmode')).toBe('require');
  });

  it('leaves the URL alone when nothing is configured, and never overrides the URL', () => {
    expect(withPoolSettings(base, {})).toBe(base);
    const own = `${base}&connection_limit=3`;
    expect(
      new URL(withPoolSettings(own, { DATABASE_CONNECTION_LIMIT: '9' })!).searchParams.get(
        'connection_limit',
      ),
    ).toBe('3');
  });
});
