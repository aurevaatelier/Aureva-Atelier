import { z } from 'zod';
import { parseKey } from '../admin-auth/admin-crypto';

const bool = (fallback: 'true' | 'false') => z.enum(['true', 'false']).default(fallback);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Free-form deployment name used by monitoring (e.g. "staging", "production"). */
  APP_ENV: z.string().default('local'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_GLOBAL_PREFIX: z.string().default('api'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /**
   * Express "trust proxy": how many reverse proxies sit in front of the API. Behind a platform load
   * balancer (Render) this must be 1 so rate limits key on the real client IP from X-Forwarded-For.
   * Never "true" - that would let any client spoof its IP.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Header in which the platform edge states the caller's address (Render: true-client-ip). */
  CLIENT_IP_HEADER: z.string().regex(/^[A-Za-z0-9-]+$/).optional(),
  /** Shared with the storefront so it may pass on the visitor's address. Same value on both. */
  PROXY_SHARED_SECRET: z.string().min(32).optional(),
  /** Milliseconds before a request is abandoned. */
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  /**
   * Admin security. TOTP_ENCRYPTION_KEY encrypts authenticator secrets at rest: 32 random bytes,
   * base64 (generate with `openssl rand -base64 32`). Required in production.
   */
  TOTP_ENCRYPTION_KEY: z.string().optional(),
  ADMIN_ACCESS_TTL: z.string().default('15m'),
  /** Idle limit: a session not refreshed for this long ends and needs a fresh 2FA challenge. */
  ADMIN_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  /** Absolute limit on one admin session, however active. */
  ADMIN_SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  /** Password -> 2FA step must finish within this time. */
  ADMIN_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(300),
  ADMIN_INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  ADMIN_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
  /** Cookie that carries the admin refresh token (HttpOnly). none needs HTTPS. */
  ADMIN_COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  ADMIN_COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  ADMIN_COOKIE_DOMAIN: z.string().optional(),
  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  // Image storage (optional until product photos are uploaded from the admin)
  CLOUDINARY_URL: z.string().optional(),
  /** Cloudinary folder for homepage media (tests use their own folder). */
  /** Cloudinary folder for customer review photos (tests use their own folder). */
  REVIEW_MEDIA_FOLDER: z
    .string()
    .regex(/^[a-z0-9][a-z0-9/_-]{0,80}$/, 'lowercase letters, digits, "-", "_" and "/" only')
    .optional(),
  HOMEPAGE_MEDIA_FOLDER: z
    .string()
    .regex(/^[a-z0-9][a-z0-9/_-]{0,80}$/, 'lowercase letters, digits, "-", "_" and "/" only')
    .optional(),
  // Checkout
  /** Kill-switch: "false" keeps the storefront browsable but refuses new orders. */
  CHECKOUT_ENABLED: bool('true'),
  GUEST_CHECKOUT_ENABLED: bool('true'),
  CART_ABANDON_DAYS: z.coerce.number().int().positive().default(30),
  // 0 disables the background sweeper (it can still be run from the admin API)
  MAINTENANCE_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(60),
  // Orders: how long after delivery a customer may request a return (set to your policy)
  RETURN_WINDOW_DAYS: z.coerce.number().int().min(0).default(7),
  // Public storefront URL, used for links in e-mails
  APP_URL: z.string().url().default('http://localhost:3000'),
  // Password reset links stay valid for this many minutes
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  // E-mail (Resend). Without a key, e-mails are queued in the database but not sent.
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Aureva Atelier <orders@example.com>'),
  // Per-purpose senders ("Name <address>"); each falls back to EMAIL_FROM.
  EMAIL_FROM_ORDERS: z.string().optional(),
  EMAIL_FROM_ACCOUNT: z.string().optional(),
  EMAIL_FROM_ADMIN: z.string().optional(),
  /** A monitored inbox: replies go here and it is shown in e-mail footers. */
  EMAIL_REPLY_TO: z.string().email().optional(),
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  // 0 disables the background e-mail worker
  EMAIL_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(15),
  // Monitoring (optional; without a DSN nothing is sent)
  SENTRY_DSN: z.string().url().optional().or(z.literal('')),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
});

export type Env = z.infer<typeof envSchema>;

function parseCorsOrigins(value: string): string[] {
  const entries = value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    throw new Error('CORS_ORIGINS must contain at least one explicit origin');
  }

  const origins = new Set<string>();
  for (const origin of entries) {
    if (origin.includes('*')) {
      throw new Error('CORS origins must not contain wildcards');
    }
    try {
      const parsed = new URL(origin);
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.origin !== origin ||
        parsed.username ||
        parsed.password
      ) {
        throw new Error();
      }
      origins.add(parsed.origin);
    } catch {
      throw new Error(
        'CORS_ORIGINS must be comma-separated HTTP(S) origins without paths or credentials',
      );
    }
  }
  return [...origins];
}

/** Values that must never reach production: templates, examples and test fixtures. */
const PLACEHOLDER = /change-?me|placeholder|example|secret-?here|your[-_]|test-|e2e-|dummy|xxxx/i;

/**
 * Rough strength check for a generated secret: long, and not a short pattern repeated. A value from
 * `openssl rand -base64 48` / `crypto.randomBytes(48)` passes easily; "aaaa..." or a word does not.
 */
function weakSecret(value: string): string | null {
  if (value.length < 64) return 'must be at least 64 characters (generate it, do not type it)';
  if (PLACEHOLDER.test(value)) return 'looks like a placeholder or test value';
  if (new Set(value).size < 20) return 'is not random enough (too few distinct characters)';
  return null;
}

const isLocalUrl = (u: string) =>
  /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(u);

/**
 * Extra rules for NODE_ENV=production (staging runs in production mode too). Returns every problem
 * at once so a misconfigured deployment is fixed in one go. Values are never echoed.
 */
export function productionProblems(env: Env): string[] {
  const problems: string[] = [];
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    const why = weakSecret(env[key]);
    if (why) problems.push(`${key} ${why}`);
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  if (!parseKey(env.TOTP_ENCRYPTION_KEY)) {
    problems.push('TOTP_ENCRYPTION_KEY must be 32 random bytes (base64 or 64 hex characters): openssl rand -base64 32');
  } else if (env.TOTP_ENCRYPTION_KEY === env.JWT_ACCESS_SECRET || env.TOTP_ENCRYPTION_KEY === env.JWT_REFRESH_SECRET) {
    problems.push('TOTP_ENCRYPTION_KEY must be a dedicated key, not reused from a JWT secret');
  }
  if (env.ADMIN_COOKIE_SECURE === 'false') problems.push('ADMIN_COOKIE_SECURE must not be false in production');
  const origins = parseCorsOrigins(env.CORS_ORIGINS);
  if (origins.length === 0) problems.push('CORS_ORIGINS must list the storefront origin(s)');
  for (const o of origins) {
    if (o === '*' || o.includes('*')) problems.push('CORS_ORIGINS must not contain wildcards');
    else if (!/^https:\/\//.test(o)) problems.push(`CORS_ORIGINS entries must be https:// origins`);
  }
  if (isLocalUrl(env.APP_URL) || !env.APP_URL.startsWith('https://')) {
    problems.push('APP_URL must be the public https:// storefront URL');
  }
  if (/[?&]sslmode=disable/i.test(env.DATABASE_URL)) {
    problems.push('DATABASE_URL must not disable TLS (sslmode=disable)');
  }
  if (env.LOG_LEVEL === 'debug' || env.LOG_LEVEL === 'trace') {
    problems.push('LOG_LEVEL must be info or quieter in production');
  }
  if (process.env.RATE_LIMIT_OVERRIDE) {
    problems.push('RATE_LIMIT_OVERRIDE is a test-only setting and must not be set');
  }
  return problems;
}

/** Used by ConfigModule.validate - fails fast at boot with a readable message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  // Hosting platforms (Render, Heroku-style) inject PORT; use it unless API_PORT is set explicitly.
  const input = { ...raw };
  if (input.API_PORT === undefined && input.PORT !== undefined) input.API_PORT = input.PORT;

  // CORS_ORIGIN is the singular legacy spelling used by existing local/tunnel setups. Prefer the
  // canonical CORS_ORIGINS when set, and fail if both spellings disagree.
  const configuredOrigins = input.CORS_ORIGINS;
  const legacyOrigins = input.CORS_ORIGIN;
  const normalizeList = (value: string) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
      .join(',');
  if (
    typeof configuredOrigins === 'string' &&
    typeof legacyOrigins === 'string' &&
    normalizeList(configuredOrigins) !== normalizeList(legacyOrigins)
  ) {
    throw new Error('CORS_ORIGIN and CORS_ORIGINS contain conflicting origin lists');
  }
  if (configuredOrigins === undefined && typeof legacyOrigins === 'string') {
    input.CORS_ORIGINS = legacyOrigins;
  }
  delete input.CORS_ORIGIN;

  const parsed = envSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const validated = {
    ...parsed.data,
    CORS_ORIGINS: parseCorsOrigins(parsed.data.CORS_ORIGINS).join(','),
  };
  if (validated.NODE_ENV === 'production') {
    const problems = productionProblems(validated);
    if (problems.length) {
      throw new Error(
        `Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
      );
    }
  }
  return validated;
}
