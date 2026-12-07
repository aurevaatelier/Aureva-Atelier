/**
 * Security regression suite (final production security audit, 2026-11-28).
 *
 * Each block names the finding it guards (see SECURITY_AUDIT.md). The route-walk tests at the top
 * are an independent check: they discover every route the running app registers and verify its
 * authentication boundary, so a new endpoint cannot silently ship without a guard.
 */
import { createHmac } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { safeRelativePath } from '@aureva/shared';
import {
  ADDRESS,
  addToBag,
  auth,
  createAdmin,
  createCtx,
  placeOrder,
  registerCustomer,
  resetDb,
  seedCatalog,
  type Fixture,
  type TestCtx,
} from './helpers';

const FAKE_ID = 'cmaaaaaaaaaaaaaaaaaaaaaaa';

/** Routes that are deliberately reachable without a token (see API_SECURITY_MATRIX.md). */
const PUBLIC_ROUTES = new Set([
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'GET /api/v1/auth/config',
  'POST /api/v1/auth/forgot-password',
  'POST /api/v1/auth/reset-password',
  'GET /api/v1/products',
  'GET /api/v1/catalog',
  'GET /api/v1/catalog/suggest',
  'GET /api/v1/collections',
  'GET /api/v1/products/:slug',
  'GET /api/v1/products/:slug/related',
  'GET /api/v1/categories',
  'GET /api/v1/collections/featured',
  'GET /api/v1/collections/:slug',
  'GET /api/v1/testimonials',
  'GET /api/v1/cart',
  'POST /api/v1/cart/items',
  'PATCH /api/v1/cart/items/:itemId',
  'DELETE /api/v1/cart/items/:itemId',
  'POST /api/v1/cart/coupon',
  'DELETE /api/v1/cart/coupon',
  'GET /api/v1/checkout/config',
  'POST /api/v1/checkout/orders',
  'POST /api/v1/checkout/quote',
  'POST /api/v1/checkout/validate',
  'GET /api/v1/delivery/check',
  'GET /api/v1/health/live',
  'GET /api/v1/health/ready',
  'GET /api/v1/health',
  'GET /api/v1/homepage',
  'POST /api/v1/newsletter/subscribe',
  'GET /api/v1/orders/:ref',
  'GET /api/v1/orders/:ref/history',
  'GET /api/v1/products/:productId/reviews',
  'GET /api/v1/products/:productId/reviews/summary',
  'GET /api/v1/products/:productId/reviews/photos',
  'GET /api/v1/wishlist/guest-products',
  // Pre-session admin steps: guarded by one-time tokens, or by the session cookie plus CSRF.
  'POST /api/v1/auth/verify-email',
  'POST /api/v1/admin-auth/login',
  'POST /api/v1/admin-auth/2fa/enroll/start',
  'POST /api/v1/admin-auth/2fa/enroll/confirm',
  'POST /api/v1/admin-auth/2fa/enroll/complete',
  'POST /api/v1/admin-auth/2fa/verify',
  'POST /api/v1/admin-auth/refresh',
  'POST /api/v1/admin-auth/logout',
  'POST /api/v1/admin-auth/forgot-password',
  'POST /api/v1/admin-auth/reset-password',
  'GET /api/v1/admin-auth/invitation',
  'POST /api/v1/admin-auth/invitation/accept',
]);

/** Every admin role may manage its own account security (scoped to the caller). */
const OWN_ACCOUNT_WRITES = [
  'POST /api/v1/admin-auth/reauth',
  'DELETE /api/v1/admin-auth/sessions/:id',
  'POST /api/v1/admin-auth/password',
  'POST /api/v1/admin-auth/recovery-codes',
  'POST /api/v1/admin-auth/2fa/replace/start',
  'POST /api/v1/admin-auth/2fa/replace/confirm',
];

interface RouteInfo {
  method: string;
  path: string;
}

/** Every route registered on the underlying Express app (works for Express 4 and 5). */
function registeredRoutes(ctx: TestCtx): RouteInfo[] {
  const instance = ctx.app.getHttpAdapter().getInstance() as {
    _router?: { stack: unknown[] };
    router?: { stack: unknown[] };
  };
  const stack = (instance._router ?? instance.router)?.stack ?? [];
  const out: RouteInfo[] = [];
  for (const layer of stack as { route?: { path: string; methods: Record<string, boolean> } }[]) {
    // Nest also registers catch-all 404 handlers (/api$, /api/*); only real endpoints matter here.
    if (!layer.route || !layer.route.path.startsWith('/api/v1/')) continue;
    for (const [m, on] of Object.entries(layer.route.methods)) {
      if (on && m !== '_all') out.push({ method: m.toUpperCase(), path: layer.route.path });
    }
  }
  return out;
}

const concrete = (path: string) => path.replace(/:[A-Za-z]+/g, FAKE_ID);

/** Status for one call; a transport error is reported as text so one bad route cannot hide others. */
async function send(
  ctx: TestCtx,
  r: RouteInfo,
  token?: string,
): Promise<{ status: number | string }> {
  const req = (ctx.http() as unknown as Record<string, (p: string) => ReturnType<TestCtx['http']>>)[
    r.method.toLowerCase()
  ]!(concrete(r.path)) as unknown as import('supertest').Test;
  if (token) req.set('Authorization', `Bearer ${token}`);
  try {
    return await (r.method === 'GET' || r.method === 'DELETE' ? req : req.send({}));
  } catch (err) {
    return { status: `error: ${(err as Error).message}` };
  }
}

describe('security audit regressions', () => {
  let ctx: TestCtx;
  let fx: Fixture;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma, { S: 20, M: 20 });
  });

  // ───────────── independent route walk (function-level authorisation) ─────────────

  describe('route inventory', () => {
    it('discovers the full route table', () => {
      const routes = registeredRoutes(ctx);
      expect(routes.length).toBeGreaterThan(100);
      // every route the allow-list names really exists (no stale entries)
      const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
      for (const p of PUBLIC_ROUTES) expect(keys).toContain(p);
    });

    it('rejects anonymous calls (401) on every non-public route', async () => {
      const failures: string[] = [];
      for (const r of registeredRoutes(ctx)) {
        if (PUBLIC_ROUTES.has(`${r.method} ${r.path}`)) continue;
        const res = await send(ctx, r);
        if (res.status !== 401) failures.push(`${r.method} ${r.path} -> ${res.status}`);
      }
      expect(failures).toEqual([]);
    });

    it('rejects customer tokens (403) on every admin route', async () => {
      const { token } = await registerCustomer(ctx, 'walker@example.com');
      const failures: string[] = [];
      const adminRoutes = registeredRoutes(ctx).filter(
        (x) => x.path.startsWith('/api/v1/admin') && !PUBLIC_ROUTES.has(`${x.method} ${x.path}`),
      );
      for (const r of adminRoutes) {
        const res = await send(ctx, r, token);
        if (res.status !== 403) failures.push(`${r.method} ${r.path} -> ${res.status}`);
      }
      expect(failures).toEqual([]);
    });

    it('rejects the SUPPORT role (403) on every admin write except order notes and media status', async () => {
      // SUPPORT may read and add internal order notes; polling a video's processing status is a read.
      const allowed = new Set([
        'POST /api/v1/admin/orders/:id/notes',
        'POST /api/v1/admin/homepage/media/:id/refresh',
        ...OWN_ACCOUNT_WRITES,
      ]);
      const support = await createAdmin(ctx, 'walker-support@example.com', 'SUPPORT');
      const failures: string[] = [];
      const writes = registeredRoutes(ctx).filter(
        (x) =>
          x.path.startsWith('/api/v1/admin') &&
          x.method !== 'GET' &&
          !PUBLIC_ROUTES.has(`${x.method} ${x.path}`) &&
          !allowed.has(`${x.method} ${x.path}`),
      );
      expect(writes.length).toBeGreaterThan(40);
      for (const r of writes) {
        const res = await send(ctx, r, support);
        if (res.status !== 403) failures.push(`${r.method} ${r.path} -> ${res.status}`);
      }
      // the CSV export is a read with personal data: also refused to SUPPORT
      const exp = await send(ctx, { method: 'GET', path: '/api/v1/admin/orders/export' }, support);
      if (exp.status !== 403) failures.push(`GET /api/v1/admin/orders/export -> ${exp.status}`);
      expect(failures).toEqual([]);
    });

    it('rejects admin tokens (403) on every customer-only route', async () => {
      const admin = await createAdmin(ctx, 'walker-admin@example.com', 'SUPER_ADMIN');
      const failures: string[] = [];
      for (const r of registeredRoutes(ctx)) {
        const key = `${r.method} ${r.path}`;
        if (PUBLIC_ROUTES.has(key) || r.path.startsWith('/api/v1/admin')) continue;
        const res = await send(ctx, r, admin);
        if (res.status !== 403) failures.push(`${key} -> ${res.status}`);
      }
      expect(failures).toEqual([]);
    });
  });

  // ───────────── token validation ─────────────

  describe('access-token validation', () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

    it('rejects expired, tampered, unsigned and wrong-key tokens', async () => {
      const { token, userId } = await registerCustomer(ctx, 'tok@example.com');
      const jwt = ctx.app.get(JwtService, { strict: false });
      const expired = await jwt.signAsync(
        { sub: userId, email: 'tok@example.com', type: 'user' },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: -10 },
      );
      const [h, , s] = token.split('.');
      const tampered = `${h}.${b64({ sub: 'someone-else', email: 'x@example.com', type: 'admin' })}.${s}`;
      const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: userId, email: 'tok@example.com', type: 'user' })}.`;
      const refreshKeyed = await jwt.signAsync(
        { sub: userId, email: 'tok@example.com', type: 'user' },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '15m' },
      );
      // HS512 with the right secret: algorithm must be pinned to HS256
      const head = b64({ alg: 'HS512', typ: 'JWT' });
      const body = b64({
        sub: userId,
        email: 'tok@example.com',
        type: 'user',
        exp: Math.floor(Date.now() / 1000) + 600,
      });
      const hs512 = `${head}.${body}.${createHmac('sha512', process.env.JWT_ACCESS_SECRET!).update(`${head}.${body}`).digest('base64url')}`;

      expect((await ctx.http().get('/api/v1/account/me').set(auth(token))).status).toBe(200);
      const named = { expired, tampered, none, refreshKeyed, hs512, garbage: 'garbage' };
      const accepted: string[] = [];
      for (const [name, bad] of Object.entries(named)) {
        const res = await ctx.http().get('/api/v1/account/me').set(auth(bad));
        if (res.status !== 401) accepted.push(`${name} -> ${res.status}`);
      }
      expect(accepted).toEqual([]);
    });

    it('refuses an access token presented as a refresh token', async () => {
      const { token } = await registerCustomer(ctx, 'swap@example.com');
      const res = await ctx.http().post('/api/v1/auth/refresh').send({ refreshToken: token });
      expect(res.status).toBe(401);
    });
  });

  // ───────────── F-03 / F-04: refresh tokens ─────────────

  describe('refresh tokens', () => {
    const login = async (email: string, password = 'Passw0rd!x') =>
      ctx.http().post('/api/v1/auth/login').send({ email, password });

    it('F-03: a suspended customer cannot keep refreshing an old session', async () => {
      await registerCustomer(ctx, 'susp@example.com');
      const { body } = await login('susp@example.com');
      await ctx.prisma.user.update({
        where: { email: 'susp@example.com' },
        data: { status: 'SUSPENDED' },
      });
      const res = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: body.tokens.refreshToken });
      expect(res.status).toBe(401);
    });

    it('F-03: the customer refresh endpoint never extends an admin session', async () => {
      // Admin sessions live only behind /admin-auth (two-factor, HttpOnly cookie).
      const admin = await ctx.prisma.adminUser.create({
        data: { email: 'gone@example.com', name: 'Gone', role: 'MANAGER', passwordHash: 'x' },
      });
      const refreshToken = await ctx.app
        .get(JwtService, { strict: false })
        .signAsync(
          { sub: admin.id, email: admin.email, type: 'admin' },
          { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '15m' },
        );
      const res = await ctx.http().post('/api/v1/auth/refresh').send({ refreshToken });
      expect(res.status).toBe(401);
    });

    it('F-04: one refresh token cannot be redeemed twice, even concurrently', async () => {
      await registerCustomer(ctx, 'race@example.com');
      const { body } = await login('race@example.com');
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          ctx.http().post('/api/v1/auth/refresh').send({ refreshToken: body.tokens.refreshToken }),
        ),
      );
      expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    });

    it('a logged-out (revoked) session cannot be refreshed', async () => {
      await registerCustomer(ctx, 'out@example.com');
      const { body } = await login('out@example.com');
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/logout')
            .send({ refreshToken: body.tokens.refreshToken })
        ).status,
      ).toBe(204);
      expect(
        (
          await ctx
            .http()
            .post('/api/v1/auth/refresh')
            .send({ refreshToken: body.tokens.refreshToken })
        ).status,
      ).toBe(401);
    });
  });

  // ───────────── F-05 / F-06: brute force and enumeration ─────────────

  describe('sign-in abuse', () => {
    it('F-05: locks a customer account after repeated failures, even with the right password', async () => {
      await registerCustomer(ctx, 'brute@example.com');
      for (let i = 0; i < 10; i++) {
        const r = await ctx
          .http()
          .post('/api/v1/auth/login')
          .send({ email: 'brute@example.com', password: `wrong-${i}` });
        expect(r.status).toBe(401);
      }
      const locked = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: 'brute@example.com', password: 'Passw0rd!x' });
      expect(locked.status).toBe(429);
      expect(locked.body.code).toBe('LOGIN_LOCKED');
    });

    it('F-05: locks admin sign-in after 5 failures, and records each failure', async () => {
      await ctx.prisma.adminUser.create({
        data: {
          email: 'boss@example.com',
          name: 'Boss',
          role: 'SUPER_ADMIN',
          passwordHash: await bcrypt.hash('AdminPass1!', 4),
        },
      });
      for (let i = 0; i < 5; i++) {
        await ctx
          .http()
          .post('/api/v1/admin-auth/login')
          .send({ email: 'boss@example.com', password: `nope-${i}` });
      }
      const locked = await ctx
        .http()
        .post('/api/v1/admin-auth/login')
        .send({ email: 'boss@example.com', password: 'AdminPass1!' });
      expect(locked.status).toBe(429);
      const rows = await ctx.prisma.auditLog.findMany({
        where: { action: 'admin.login', result: 'FAILURE' },
      });
      expect(rows).toHaveLength(5);
      // the security log never stores the password
      expect(JSON.stringify(rows)).not.toMatch(/nope-/);
    });

    it('F-05: locking behaves identically for unknown addresses (no enumeration)', async () => {
      for (let i = 0; i < 10; i++) {
        await ctx
          .http()
          .post('/api/v1/auth/login')
          .send({ email: 'nobody@example.com', password: `wrong-${i}` });
      }
      const r = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'whatever1' });
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('LOGIN_LOCKED');
    });

    it('F-06: an unknown e-mail costs a full password check (no timing enumeration)', async () => {
      await ctx.prisma.user.create({
        data: {
          email: 'timed@example.com',
          name: 'Timed',
          passwordHash: await bcrypt.hash('Passw0rd!x', 12),
        },
      });
      const time = async (email: string) => {
        const t = process.hrtime.bigint();
        await ctx.http().post('/api/v1/auth/login').send({ email, password: 'wrong-pass-1' });
        return Number(process.hrtime.bigint() - t) / 1e6;
      };
      const known: number[] = [];
      const unknown: number[] = [];
      for (let i = 0; i < 3; i++) {
        known.push(await time('timed@example.com'));
        unknown.push(await time(`ghost${i}@example.com`));
      }
      expect(Math.min(...unknown)).toBeGreaterThan(Math.min(...known) * 0.5);
    });
  });

  // ───────────── F-02: guest order links ─────────────

  describe('guest order access token', () => {
    it('F-02: is a 256-bit random value, not a time-based id', async () => {
      const { cartToken } = await addToBag(ctx, fx.variants.S, 1);
      const res = await placeOrder(ctx, { cartToken });
      expect(res.status).toBe(201);
      expect(res.body.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it('opens only with the exact token; arrays and near-misses are refused', async () => {
      const { cartToken } = await addToBag(ctx, fx.variants.S, 1);
      const { body } = await placeOrder(ctx, { cartToken });
      const url = `/api/v1/orders/${body.orderNumber}`;
      expect((await ctx.http().get(url).query({ token: body.accessToken })).status).toBe(200);
      expect((await ctx.http().get(`${url}?token=${body.accessToken}&token=x`)).status).toBe(404);
      expect(
        (
          await ctx
            .http()
            .get(url)
            .query({ token: body.accessToken.slice(0, -1) })
        ).status,
      ).toBe(404);
      expect((await ctx.http().get(url)).status).toBe(404);
    });
  });

  // ───────────── F-09: caching of personal data ─────────────

  describe('cache headers', () => {
    it('F-09: personal and admin responses are never stored by caches; public catalogue is unchanged', async () => {
      const { token } = await registerCustomer(ctx, 'cache@example.com');
      const admin = await createAdmin(ctx, 'cache-admin@example.com');
      const me = await ctx.http().get('/api/v1/account/me').set(auth(token));
      expect(me.headers['cache-control']).toMatch(/no-store/);
      const adm = await ctx.http().get('/api/v1/admin/orders').set(auth(admin));
      expect(adm.headers['cache-control']).toMatch(/no-store/);
      const cart = await ctx.http().get('/api/v1/cart');
      expect(cart.headers['cache-control']).toMatch(/no-store/);
      const catalog = await ctx.http().get('/api/v1/categories');
      expect(catalog.headers['cache-control'] ?? '').not.toMatch(/no-store/);
    });
  });

  // ───────────── F-16: query type confusion ─────────────

  describe('query parameter handling', () => {
    it('F-16: repeated ids on the public guest-wishlist endpoint is not a server error', async () => {
      const res = await ctx
        .http()
        .get(`/api/v1/wishlist/guest-products?ids=${fx.productId}&ids=abc`);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].product.slug).toBe('test-dress');
    });
  });

  // ───────────── F-21: per-customer coupon limit under concurrency ─────────────

  describe('coupon abuse', () => {
    it('F-21: a once-per-customer coupon cannot be used twice by simultaneous orders', async () => {
      await ctx.prisma.coupon.create({
        data: {
          code: 'ONCE',
          discountType: 'PERCENTAGE',
          discountValue: 10,
          isActive: true,
          perUserLimit: 1,
        },
      });
      const bags = await Promise.all([1, 2, 3].map(() => addToBag(ctx, fx.variants.S, 1)));
      for (const b of bags) {
        const r = await ctx
          .http()
          .post('/api/v1/cart/coupon')
          .set('X-Cart-Token', b.cartToken!)
          .send({ code: 'ONCE' });
        expect(r.status).toBe(201);
      }
      const results = await Promise.all(
        bags.map((b) => placeOrder(ctx, { cartToken: b.cartToken })),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      const uses = await ctx.prisma.couponUsage.count({ where: { email: ADDRESS.email } });
      expect(uses).toBe(1);
    });

    it('price fields sent by the client never change what is charged', async () => {
      const { cartToken } = await addToBag(ctx, fx.variants.S, 1);
      const res = await placeOrder(
        ctx,
        { cartToken },
        { total: 1, grandTotal: 1, unitPrice: 1, discount: 999999 },
      );
      expect(res.status).toBe(201);
      const o = await ctx.prisma.order.findUniqueOrThrow({
        where: { orderNumber: res.body.orderNumber },
      });
      expect(o.grandTotal).toBe(200000 + 5000);
    });
  });

  // ───────────── mass assignment / privilege escalation ─────────────

  describe('mass assignment', () => {
    it('a customer cannot set status, e-mail or role through the profile', async () => {
      const { token, userId } = await registerCustomer(ctx, 'mass@example.com');
      const res = await ctx.http().patch('/api/v1/account/me').set(auth(token)).send({
        name: 'Mass Assign',
        status: 'ACTIVE',
        role: 'SUPER_ADMIN',
        email: 'admin@example.com',
        passwordHash: 'x',
        type: 'admin',
      });
      expect(res.status).toBe(200);
      const u = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(u.email).toBe('mass@example.com');
      expect(u.passwordHash).not.toBe('x');
      expect(await ctx.prisma.adminUser.count()).toBe(0);
    });

    it('registration cannot create an admin or pre-verified account', async () => {
      const res = await ctx.http().post('/api/v1/auth/register').send({
        name: 'Sneaky',
        email: 'sneaky@example.com',
        password: 'Passw0rd!x',
        role: 'SUPER_ADMIN',
        status: 'SUSPENDED',
        emailVerifiedAt: new Date().toISOString(),
      });
      expect(res.status).toBe(201);
      const u = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'sneaky@example.com' } });
      expect(u.status).toBe('ACTIVE');
      expect(u.emailVerifiedAt).toBeNull();
      expect(await ctx.prisma.adminUser.count()).toBe(0);
      const me = await ctx
        .http()
        .get('/api/v1/admin/orders')
        .set(auth(res.body.tokens.accessToken));
      expect(me.status).toBe(403);
    });
  });

  // ───────────── F-12 mitigation: bounded request sizes ─────────────

  describe('request size limits', () => {
    it('F-22: rejects JSON bodies over 100 kB with 413 (not a 500), before validation', async () => {
      const huge = { email: 'a@example.com', password: 'x'.repeat(10), pad: 'y'.repeat(150_000) };
      const res = await ctx.http().post('/api/v1/auth/login').send(huge);
      expect(res.status).toBe(413);
    });

    it('malformed JSON is a 400 without parser internals', async () => {
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": ');
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toMatch(/SyntaxError|at JSON\.parse|node_modules/);
    });

    it('caps oversized arrays in validated input', async () => {
      const { token } = await registerCustomer(ctx, 'arr@example.com');
      // 101 items: over the schema's .max(100); a few thousand would hit the 100 kB body limit first.
      const items = Array.from({ length: 101 }, (_, i) => ({ productId: `p${i}` }));
      const res = await ctx.http().post('/api/v1/wishlist/merge').set(auth(token)).send({ items });
      expect(res.status).toBe(400);
      expect(await ctx.prisma.wishlist.count()).toBe(0);
    });

    it('GHSA-mrhx-c7xc-m3w5: huge arrays are refused before schema validation', async () => {
      const { token } = await registerCustomer(ctx, 'huge@example.com');
      // Under the 100 kB body limit, yet tens of thousands of failing elements.
      const items = Array.from({ length: 30_000 }, () => ({}));
      const res = await ctx.http().post('/api/v1/wishlist/merge').set(auth(token)).send({ items });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('too many items');
      expect(JSON.stringify(res.body).length).toBeLessThan(500);
    });

    it('never echoes more than 20 validation messages', async () => {
      const { token } = await registerCustomer(ctx, 'many@example.com');
      const items = Array.from({ length: 100 }, () => ({}));
      const res = await ctx.http().post('/api/v1/wishlist/merge').set(auth(token)).send({ items });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body).match(/items\.\d+/g)!.length).toBeLessThanOrEqual(20);
    });
  });

  // ───────────── F-19: security event logging ─────────────

  describe('security logging', () => {
    it('logs denied requests as structured events without credentials', async () => {
      const { token } = await registerCustomer(ctx, 'logme@example.com');
      const warn = jest.spyOn(Logger.prototype, 'warn');
      try {
        await ctx.http().get('/api/v1/admin/orders').set(auth(token));
        await ctx.http().get('/api/v1/account/me');
        const events = warn.mock.calls.map((c) => c[0] as { event?: string });
        expect(events.map((e) => e?.event)).toEqual(
          expect.arrayContaining(['security.forbidden', 'security.unauthenticated']),
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
      } finally {
        warn.mockRestore();
      }
    });

    it('never echoes a guest-order token back in an error body', async () => {
      const res = await ctx
        .http()
        .get('/api/v1/orders/AA-0000-000000?token=super-secret-token-value');
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain('super-secret-token-value');
    });
  });

  // ───────────── injection probes ─────────────

  describe('injection probes', () => {
    it('SQL metacharacters in search and lookups are treated as data', async () => {
      for (const q of [
        "' OR 1=1 --",
        "'; DROP TABLE users; --",
        "%' UNION SELECT * FROM admin_users --",
      ]) {
        const r = await ctx.http().get('/api/v1/catalog').query({ q });
        expect(r.status).toBe(200);
        const o = await ctx.http().get(`/api/v1/orders/${encodeURIComponent(q)}`);
        expect(o.status).toBe(404);
      }
      expect(await ctx.prisma.product.count()).toBe(1);
    });

    it('prototype-pollution payloads do not reach the prototype', async () => {
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send(
          '{"email":"a@example.com","password":"x","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}',
        );
      await ctx
        .http()
        .get('/api/v1/catalog?__proto__[polluted]=1&constructor[prototype][polluted]=1');
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
  });
});

// ───────────── F-01: open redirect (pure function, shared with the storefront) ─────────────

describe('F-01 safeRelativePath (post-login redirect target)', () => {
  it.each([
    ['/account/orders', '/account/orders'],
    ['/checkout?step=2#pay', '/checkout?step=2#pay'],
    ['/\\evil.com', '/account'],
    ['/\t/evil.com', '/account'],
    ['/\\\\evil.com', '/account'],
    ['//evil.com', '/account'],
    ['https://evil.com', '/account'],
    ['javascript:alert(1)', '/account'],
    ['/%2F%2Fevil.com', '/%2F%2Fevil.com'],
    ['', '/account'],
    [null, '/account'],
  ])('%j -> %j', (input, expected) => {
    expect(safeRelativePath(input as string | null)).toBe(expected);
  });
});
