import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_GLOBAL_PREFIX: z.string().default('api'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  // Image storage (optional until product photos are uploaded from the admin)
  CLOUDINARY_URL: z.string().optional(),
  // Checkout
  GUEST_CHECKOUT_ENABLED: z.enum(['true', 'false']).default('true'),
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
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  // 0 disables the background e-mail worker
  EMAIL_WORKER_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(15),
});

export type Env = z.infer<typeof envSchema>;

/** Used by ConfigModule.validate - fails fast at boot with a readable message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (
    parsed.data.NODE_ENV === 'production' &&
    /change-me/.test(parsed.data.JWT_ACCESS_SECRET + parsed.data.JWT_REFRESH_SECRET)
  ) {
    throw new Error('Placeholder JWT secrets must not be used in production');
  }
  return parsed.data;
}
