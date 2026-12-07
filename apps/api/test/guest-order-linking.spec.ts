import { createHash } from 'node:crypto';
import {
  ADDRESS,
  addToBag,
  auth,
  createAdmin,
  createCtx,
  orderAsCustomer,
  placeOrder,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';
import { GuestOrderLinkingService } from '../src/orders/guest-order-linking.service';

const PASSWORD = 'Passw0rd!x';
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

describe('Guest orders are linked to the account that verifies their e-mail', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let admin: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma, { S: 50, M: 50 });
    admin = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
  });

  // ───────── helpers ─────────

  /** A signed-out checkout with this contact e-mail. */
  async function guestOrder(email: string, variant: 'S' | 'M' = 'S', qty = 1) {
    const bag = await addToBag(ctx, fx.variants[variant], qty);
    const res = await placeOrder(
      ctx,
      { cartToken: bag.cartToken },
      { contact: { email, phone: ADDRESS.phone } },
    );
    expect(res.status).toBe(201);
    return ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.orderNumber } });
  }

  const register = (email: string) =>
    ctx
      .http()
      .post('/api/v1/auth/register')
      .send({ name: 'Asha Verma', email, password: PASSWORD });
  const login = (email: string) =>
    ctx.http().post('/api/v1/auth/login').send({ email, password: PASSWORD });

  /** The token inside the newest verification e-mail queued for `email`. */
  async function verificationToken(email: string) {
    const n = await ctx.prisma.notification.findFirstOrThrow({
      where: { template: 'email_verification', toEmail: email },
      orderBy: { createdAt: 'desc' },
    });
    const url = (n.payload as { orderUrl: string }).orderUrl;
    return new URL(url).searchParams.get('token')!;
  }

  const verify = (token: string) => ctx.http().post('/api/v1/auth/verify-email').send({ token });

  async function registerAndVerify(email: string) {
    const reg = await register(email);
    expect(reg.status).toBe(201);
    const v = await verify(await verificationToken(email));
    expect(v.status).toBe(200);
    return {
      token: reg.body.tokens.accessToken as string,
      userId: reg.body.user.id as string,
      linked: v.body.linkedOrders as number,
    };
  }

  const setStatus = (orderId: string, status: string, extra: Record<string, unknown> = {}) =>
    ctx
      .http()
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set(auth(admin))
      .send({ status, ...extra });
  async function deliver(orderId: string) {
    for (const s of ['PROCESSING', 'PACKED']) await setStatus(orderId, s).expect(200);
    await setStatus(orderId, 'SHIPPED', { carrier: 'BlueDart', trackingNumber: 'BD123' }).expect(
      200,
    );
    await setStatus(orderId, 'OUT_FOR_DELIVERY').expect(200);
    await setStatus(orderId, 'DELIVERED').expect(200);
  }

  const myOrders = async (token: string) =>
    (await ctx.http().get('/api/v1/orders?pageSize=50').set(auth(token)).expect(200)).body as {
      total: number;
      items: { orderNumber: string }[];
    };

  // ───────── 1 & 2: guest orders, then registration ─────────

  it('links every guest order after the new account verifies the address - and not before', async () => {
    const o1 = await guestOrder('asha@example.com');
    const o2 = await guestOrder('asha@example.com', 'M', 2);
    const o3 = await guestOrder('asha@example.com');
    const before = await ctx.prisma.order.findMany({
      where: { id: { in: [o1.id, o2.id, o3.id] } },
      orderBy: { id: 'asc' },
    });
    const txBefore = await ctx.prisma.inventoryTransaction.count();
    const paymentsBefore = await ctx.prisma.payment.findMany({ orderBy: { id: 'asc' } });

    const reg = await register('asha@example.com');
    expect(reg.status).toBe(201);
    // Registration alone reveals and links nothing.
    expect(reg.body).toMatchObject({ emailVerified: false });
    expect(reg.body.linkedOrders).toBeUndefined();
    const token = reg.body.tokens.accessToken as string;
    expect((await myOrders(token)).total).toBe(0);
    expect(await ctx.prisma.order.count({ where: { userId: null } })).toBe(3);
    // ... and signing in again while unverified still links nothing.
    expect((await login('asha@example.com')).body).toMatchObject({
      emailVerified: false,
      linkedOrders: 0,
    });
    expect(
      (await ctx.http().post('/api/v1/account/orders/link-guest').set(auth(token)).expect(200))
        .body,
    ).toEqual({ linkedOrders: 0 });

    const v = await verify(await verificationToken('asha@example.com'));
    expect(v.status).toBe(200);
    expect(v.body).toEqual({ linkedOrders: 3 });

    const list = await myOrders(token);
    expect(list.total).toBe(3);
    expect(list.items.map((i) => i.orderNumber).sort()).toEqual(
      [o1, o2, o3].map((o) => o.orderNumber).sort(),
    );

    // Order data is preserved: only ownership and the link timestamp changed.
    const after = await ctx.prisma.order.findMany({
      where: { id: { in: [o1.id, o2.id, o3.id] } },
      orderBy: { id: 'asc' },
    });
    after.forEach((a, i) => {
      const b = before[i]!;
      expect(a.userId).toBe(reg.body.user.id);
      expect(a.linkedAt).toBeInstanceOf(Date);
      expect({ ...a, userId: null, linkedAt: null, updatedAt: null }).toEqual({
        ...b,
        updatedAt: null,
      });
    });
    expect(await ctx.prisma.inventoryTransaction.count()).toBe(txBefore);
    expect(await ctx.prisma.payment.findMany({ orderBy: { id: 'asc' } })).toEqual(paymentsBefore);

    // Audited, one entry per order, without the e-mail address.
    const logs = await ctx.prisma.auditLog.findMany({ where: { action: 'order.guest_linked' } });
    expect(logs).toHaveLength(3);
    expect(logs[0]).toMatchObject({ adminUserId: null, entityType: 'order' });
    expect(logs[0]!.metadata).toMatchObject({
      userId: reg.body.user.id,
      trigger: 'email_verified',
    });
    expect(JSON.stringify(logs)).not.toContain('asha@example.com');

    // The profile now reports the address as verified.
    expect((await ctx.http().get('/api/v1/account/me').set(auth(token))).body).toMatchObject({
      emailVerified: true,
    });
  });

  // ───────── 3, 7, 12: existing verified customer, repeated logins, another device ─────────

  it('links guest orders a verified customer placed while signed out at the next login - once', async () => {
    const c = await registerAndVerify('asha@example.com');
    const own = await orderAsCustomerWithToken(c.token);
    const guest = await guestOrder('asha@example.com');

    const first = await login('asha@example.com');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ emailVerified: true, linkedOrders: 1 });
    const second = await login('asha@example.com');
    expect(second.body.linkedOrders).toBe(0);

    const list = await myOrders(second.body.tokens.accessToken);
    expect(list.total).toBe(2);
    expect(new Set(list.items.map((i) => i.orderNumber))).toEqual(
      new Set([own, guest.orderNumber]),
    );
    expect(await ctx.prisma.auditLog.count({ where: { action: 'order.guest_linked' } })).toBe(1);
  });

  it('a session on one device picks up a guest order placed on another (My Orders sync)', async () => {
    const c = await registerAndVerify('asha@example.com');
    const deviceB = (await login('asha@example.com')).body.tokens.accessToken as string;
    const guest = await guestOrder('asha@example.com'); // placed signed-out on a third browser

    const synced = await ctx
      .http()
      .post('/api/v1/account/orders/link-guest')
      .set(auth(c.token))
      .expect(200);
    expect(synced.body).toEqual({ linkedOrders: 1 });
    // Device B (already signed in, and after a refresh) sees it with no extra step.
    const list = await myOrders(deviceB);
    expect(list.items.map((i) => i.orderNumber)).toContain(guest.orderNumber);
    await ctx.http().get(`/api/v1/orders/${guest.orderNumber}`).set(auth(deviceB)).expect(200);
  });

  // ───────── 4: different e-mail ─────────

  it('never links orders placed with a different address', async () => {
    const other = await guestOrder('someone@example.com');
    const c = await registerAndVerify('asha@example.com');
    expect(c.linked).toBe(0);
    expect((await myOrders(c.token)).total).toBe(0);
    expect(
      (await ctx.prisma.order.findUniqueOrThrow({ where: { id: other.id } })).userId,
    ).toBeNull();
    await ctx.http().get(`/api/v1/orders/${other.id}`).set(auth(c.token)).expect(404);
  });

  // ───────── 5: unverified / someone else's address ─────────

  describe('verification is required and cannot be forged', () => {
    it('ignores any e-mail or user id the browser sends', async () => {
      await guestOrder('victim@example.com');
      const attacker = await registerAndVerify('attacker@example.com');
      const res = await ctx
        .http()
        .post('/api/v1/account/orders/link-guest')
        .set(auth(attacker.token))
        .send({ email: 'victim@example.com', userId: attacker.userId });
      expect(res.body).toEqual({ linkedOrders: 0 });
      expect(await ctx.prisma.order.count({ where: { userId: null } })).toBe(1);
    });

    it('an account registered with someone else’s address gets nothing without the inbox', async () => {
      await guestOrder('victim@example.com');
      const reg = await register('victim@example.com');
      const token = reg.body.tokens.accessToken as string;
      // Repeated sign-ins and syncs do not help; guessed tokens are refused.
      expect((await login('victim@example.com')).body.linkedOrders).toBe(0);
      expect(
        (await ctx.http().post('/api/v1/account/orders/link-guest').set(auth(token))).body
          .linkedOrders,
      ).toBe(0);
      expect((await verify('x'.repeat(43))).status).toBe(400);
      expect((await myOrders(token)).total).toBe(0);
      expect(await ctx.prisma.order.count({ where: { userId: null } })).toBe(1);
    });

    it('verification links are single-use, expire, and only the newest works', async () => {
      const reg = await register('asha@example.com');
      const token = reg.body.tokens.accessToken as string;
      const firstLink = await verificationToken('asha@example.com');
      await ctx.http().post('/api/v1/account/verify-email/resend').set(auth(token)).expect(200);
      const secondLink = await verificationToken('asha@example.com');
      expect(secondLink).not.toBe(firstLink);
      expect((await verify(firstLink)).status).toBe(400); // superseded

      // Expired
      await ctx.prisma.emailVerificationToken.updateMany({
        where: { tokenHash: sha256(secondLink) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await verify(secondLink)).status).toBe(400);

      await ctx.http().post('/api/v1/account/verify-email/resend').set(auth(token)).expect(200);
      const third = await verificationToken('asha@example.com');
      expect((await verify(third)).status).toBe(200);
      expect((await verify(third)).status).toBe(400); // used
      // Only hashes are stored.
      const rows = await ctx.prisma.emailVerificationToken.findMany();
      expect(rows.every((r) => r.tokenHash.length === 64 && r.tokenHash !== third)).toBe(true);
    });

    it('a link verifies only the address it was sent to', async () => {
      const reg = await register('asha@example.com');
      const link = await verificationToken('asha@example.com');
      await guestOrder('new@example.com');
      // Simulate an address change after the link was sent.
      await ctx.prisma.user.update({
        where: { id: reg.body.user.id },
        data: { email: 'new@example.com' },
      });
      expect((await verify(link)).status).toBe(400);
      const u = await ctx.prisma.user.findUniqueOrThrow({ where: { id: reg.body.user.id } });
      expect(u.emailVerifiedAt).toBeNull();
      expect(await ctx.prisma.order.count({ where: { userId: null } })).toBe(1);
    });

    it('resend is capped, needs a customer session, and answers the same way every time', async () => {
      const reg = await register('asha@example.com');
      const token = reg.body.tokens.accessToken as string;
      for (let i = 0; i < 5; i++) {
        const r = await ctx
          .http()
          .post('/api/v1/account/verify-email/resend')
          .set(auth(token))
          .send({ email: 'victim@example.com' });
        expect(r.status).toBe(200);
        expect(r.body).toEqual({ ok: true });
      }
      // 1 at registration + 2 resends = the hourly cap of 3; never to the address in the body.
      expect(
        await ctx.prisma.notification.count({ where: { template: 'email_verification' } }),
      ).toBe(3);
      expect(
        await ctx.prisma.notification.count({ where: { toEmail: 'victim@example.com' } }),
      ).toBe(0);
      await ctx.http().post('/api/v1/account/verify-email/resend').expect(401);
      await ctx.http().post('/api/v1/account/verify-email/resend').set(auth(admin)).expect(403);
      await ctx.http().post('/api/v1/account/orders/link-guest').expect(401);
      await ctx.http().post('/api/v1/account/orders/link-guest').set(auth(admin)).expect(403);
    });

    it('a completed password reset (link sent to the inbox) also counts as verification', async () => {
      await guestOrder('asha@example.com');
      await register('asha@example.com');
      await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'asha@example.com' })
        .expect(200);
      const n = await ctx.prisma.notification.findFirstOrThrow({
        where: { template: 'password_reset' },
      });
      const resetToken = new URL((n.payload as { orderUrl: string }).orderUrl).searchParams.get(
        'token',
      )!;
      await ctx
        .http()
        .post('/api/v1/auth/reset-password')
        .send({ token: resetToken, password: 'N3wPassw0rd!x' })
        .expect(200);
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: 'asha@example.com', password: 'N3wPassw0rd!x' });
      expect(res.body).toMatchObject({ emailVerified: true, linkedOrders: 1 });
    });
  });

  // ───────── 6 + ownership conflicts ─────────

  it('never moves an order that already belongs to someone, even if its e-mail matches', async () => {
    // A signed-in customer checks out using another person's address as the contact e-mail.
    const owner = await registerAndVerify('owner@example.com');
    await addToBag(ctx, fx.variants.S, 1, { token: owner.token });
    const placed = await placeOrder(
      ctx,
      { token: owner.token },
      { contact: { email: 'asha@example.com', phone: ADDRESS.phone } },
    );
    expect(placed.status).toBe(201);

    const asha = await registerAndVerify('asha@example.com');
    expect(asha.linked).toBe(0);
    const order = await ctx.prisma.order.findUniqueOrThrow({
      where: { orderNumber: placed.body.orderNumber },
    });
    expect(order.userId).toBe(owner.userId);
    expect(order.linkedAt).toBeNull();
    // ... and the other customer cannot reach it on any route.
    for (const path of ['', '/history', '/return']) {
      await ctx.http().get(`/api/v1/orders/${order.id}${path}`).set(auth(asha.token)).expect(404);
    }
    await ctx
      .http()
      .post(`/api/v1/orders/${order.id}/cancel`)
      .set(auth(asha.token))
      .send({ reason: 'not mine' })
      .expect(404);
  });

  it('linked orders stay private to their new owner', async () => {
    const g = await guestOrder('asha@example.com');
    await registerAndVerify('asha@example.com');
    const other = await registerAndVerify('other@example.com');
    await ctx.http().get(`/api/v1/orders/${g.id}`).set(auth(other.token)).expect(404);
    await ctx
      .http()
      .post(`/api/v1/orders/${g.id}/cancel`)
      .set(auth(other.token))
      .send({ reason: 'Not my order at all' })
      .expect(404);
    // The original guest confirmation link keeps working for the inbox owner.
    await ctx.http().get(`/api/v1/orders/${g.orderNumber}?token=${g.accessToken}`).expect(200);
  });

  // ───────── 8: concurrency ─────────

  it('concurrent linking runs claim each order exactly once', async () => {
    const orders = await Promise.all([1, 2, 3, 4].map(() => guestOrder('asha@example.com')));
    await register('asha@example.com');
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'asha@example.com' } });
    await ctx.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });

    const svc = ctx.app.get(GuestOrderLinkingService);
    const results = await Promise.all([
      ...Array.from({ length: 6 }, () => svc.linkForUser(user.id, 'account')),
      login('asha@example.com').then((r) => r.body.linkedOrders as number),
      login('asha@example.com').then((r) => r.body.linkedOrders as number),
    ]);
    expect(results.reduce((a, b) => a + b, 0)).toBe(4);
    expect(await ctx.prisma.order.count({ where: { userId: user.id } })).toBe(4);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'order.guest_linked' } })).toBe(4);
    expect(orders).toHaveLength(4);
  });

  // ───────── 9 & 10: reviews, cancellation, returns, refunds ─────────

  it('previously delivered guest orders become reviewable and get the review reminder', async () => {
    const g = await guestOrder('asha@example.com');
    await deliver(g.id);
    expect(await ctx.prisma.reviewReminder.count()).toBe(0); // guests get none

    const c = await registerAndVerify('asha@example.com');
    expect(c.linked).toBe(1);
    const eligible = await ctx
      .http()
      .get('/api/v1/account/reviews/eligible')
      .set(auth(c.token))
      .expect(200);
    expect(JSON.stringify(eligible.body)).toContain(fx.productId);
    expect(await ctx.prisma.reviewReminder.count({ where: { userId: c.userId } })).toBe(1);

    const review = await ctx
      .http()
      .post(`/api/v1/products/${fx.productId}/reviews`)
      .set(auth(c.token))
      .send({ rating: 5, title: 'Lovely', body: 'Beautiful embroidery and a perfect fit for me.' });
    expect(review.status).toBe(201);
  });

  it('delivered orders outside the review window are linked without a reminder', async () => {
    const g = await guestOrder('asha@example.com');
    await deliver(g.id);
    await ctx.prisma.order.update({
      where: { id: g.id },
      data: { deliveredAt: new Date(Date.now() - 90 * 86_400_000) },
    });
    const c = await registerAndVerify('asha@example.com');
    expect(c.linked).toBe(1);
    expect(await ctx.prisma.reviewReminder.count()).toBe(0);
  });

  it('a linked order can be cancelled by its new owner, with the usual rules', async () => {
    const g = await guestOrder('asha@example.com', 'S', 2);
    const stock = (
      await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })
    ).quantity;
    const c = await registerAndVerify('asha@example.com');
    const detail = await ctx.http().get(`/api/v1/orders/${g.id}`).set(auth(c.token)).expect(200);
    expect(detail.body).toMatchObject({ canCancel: true, canReturn: false });
    const res = await ctx
      .http()
      .post(`/api/v1/orders/${g.id}/cancel`)
      .set(auth(c.token))
      .send({ reason: 'Changed my mind' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELLED');
    expect(
      (await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } }))
        .quantity,
    ).toBe(stock + 2);
  });

  it('a linked delivered order supports tracking, returns and refunds', async () => {
    const g = await guestOrder('asha@example.com');
    await deliver(g.id);
    const c = await registerAndVerify('asha@example.com');

    const history = await ctx
      .http()
      .get(`/api/v1/orders/${g.id}/history`)
      .set(auth(c.token))
      .expect(200);
    expect(JSON.stringify(history.body)).toContain('DELIVERED');
    const ret = await ctx
      .http()
      .post(`/api/v1/orders/${g.id}/return`)
      .set(auth(c.token))
      .send({ reason: 'Wrong size' });
    expect(ret.status).toBe(201);
    await ctx
      .http()
      .post(`/api/v1/admin/orders/${g.id}/return-decision`)
      .set(auth(admin))
      .send({ decision: 'APPROVE' })
      .expect(201);
    await setStatus(g.id, 'RETURNED').expect(200);
    const refund = await ctx.prisma.refund.findFirstOrThrow({ where: { orderId: g.id } });
    expect(refund.status).toBe('REQUESTED');
    const detail = await ctx.http().get(`/api/v1/orders/${g.id}`).set(auth(c.token)).expect(200);
    expect(detail.body.status).toBe('RETURNED');
    expect(detail.body.refunds).toEqual([
      expect.objectContaining({ id: refund.id, status: 'REQUESTED' }),
    ]);
  });

  // ───────── 11: existing authenticated orders ─────────

  it('leaves orders placed while signed in exactly as they were', async () => {
    const o = await orderAsCustomer(ctx, 'member@example.com', fx.variants.S);
    await ctx.prisma.user.update({
      where: { id: o.userId },
      data: { emailVerifiedAt: new Date() },
    });
    const before = await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } });
    expect(await ctx.app.get(GuestOrderLinkingService).linkForUser(o.userId, 'account')).toBe(0);
    expect(await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } })).toEqual(before);
    expect((await myOrders(o.token)).total).toBe(1);
  });

  it('coupon usage of a linked order moves with it', async () => {
    const g = await guestOrder('asha@example.com');
    // No coupon on this order: simulate a ledger row the way checkout writes it for guests.
    const coupon = await ctx.prisma.coupon.create({
      data: { code: 'WELCOME10', discountType: 'PERCENTAGE', discountValue: 10 },
    });
    await ctx.prisma.couponUsage.create({
      data: { couponId: coupon.id, orderId: g.id, userId: null, email: g.email, discount: 100 },
    });
    const c = await registerAndVerify('asha@example.com');
    expect(
      (await ctx.prisma.couponUsage.findUniqueOrThrow({ where: { orderId: g.id } })).userId,
    ).toBe(c.userId);
  });

  it('four guest orders from months and years ago all appear, newest first, mixed with later orders', async () => {
    const orders = [];
    for (let i = 0; i < 4; i++) orders.push(await guestOrder('asha@example.com'));
    const ages = [800, 400, 90, 3]; // days ago: no time limit on linking
    for (const [i, o] of orders.entries()) {
      await ctx.prisma.order.update({
        where: { id: o.id },
        data: { placedAt: new Date(Date.now() - ages[i]! * 86_400_000) },
      });
    }
    const c = await registerAndVerify('asha@example.com');
    expect(c.linked).toBe(4);

    // An order placed while signed in is the fifth, and newest of all.
    const fifth = await orderAsCustomerWithToken(c.token);
    const list = await myOrders(c.token);
    expect(list.total).toBe(5);
    expect(list.items.map((i) => i.orderNumber)).toEqual([
      fifth,
      orders[3]!.orderNumber,
      orders[2]!.orderNumber,
      orders[1]!.orderNumber,
      orders[0]!.orderNumber,
    ]);
    // Original dates, numbers and totals are preserved.
    const oldest = await ctx.prisma.order.findUniqueOrThrow({ where: { id: orders[0]!.id } });
    expect(Math.abs(oldest.placedAt.getTime() - (Date.now() - 800 * 86_400_000))).toBeLessThan(
      60_000,
    );
    expect(oldest.orderNumber).toBe(orders[0]!.orderNumber);

    // A guest order placed while signed out shows up on the next history retrieval - no sign-in,
    // no separate call - and a later sign-in on another device adds nothing twice.
    const sixth = await guestOrder('asha@example.com');
    expect((await myOrders(c.token)).items.map((i) => i.orderNumber)).toContain(sixth.orderNumber);
    expect((await login('asha@example.com')).body.linkedOrders).toBe(0);
    expect((await myOrders(c.token)).total).toBe(6);
  });

  it('matches regardless of case and surrounding whitespace in the stored address', async () => {
    const a = await guestOrder('asha@example.com');
    const b = await guestOrder('asha@example.com');
    const other = await guestOrder('ashaa@example.com');
    // Legacy rows could hold any spelling.
    await ctx.prisma.order.update({ where: { id: a.id }, data: { email: '  ASHA@Example.COM ' } });
    await ctx.prisma.order.update({ where: { id: b.id }, data: { email: 'Asha@example.com' } });
    // Registration normalises the address, so any spelling reaches the same account.
    const reg = await register('Asha@Example.com ');
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe('asha@example.com');
    const v = await verify(await verificationToken('asha@example.com'));
    const c = {
      token: reg.body.tokens.accessToken as string,
      linked: v.body.linkedOrders as number,
    };
    expect(c.linked).toBe(2);
    const list = await myOrders(c.token);
    expect(list.items.map((i) => i.orderNumber).sort()).toEqual(
      [a.orderNumber, b.orderNumber].sort(),
    );
    expect(
      (await ctx.prisma.order.findUniqueOrThrow({ where: { id: other.id } })).userId,
    ).toBeNull();
  });

  it('linked orders of every status appear in the one history', async () => {
    const delivered = await guestOrder('asha@example.com');
    const cancelled = await guestOrder('asha@example.com');
    const pending = await guestOrder('asha@example.com');
    await deliver(delivered.id);
    await setStatus(cancelled.id, 'CANCELLED', { reason: 'Customer asked' }).expect(200);
    const c = await registerAndVerify('asha@example.com');
    const list = (await ctx.http().get('/api/v1/orders').set(auth(c.token)).expect(200)).body as {
      items: { orderNumber: string; status: string }[];
    };
    const byNumber = Object.fromEntries(list.items.map((i) => [i.orderNumber, i.status]));
    expect(byNumber).toEqual({
      [delivered.orderNumber]: 'DELIVERED',
      [cancelled.orderNumber]: 'CANCELLED',
      [pending.orderNumber]: 'CONFIRMED',
    });
  });

  it('advertises whether verification e-mail can be delivered', async () => {
    const res = await ctx.http().get('/api/v1/auth/config').expect(200);
    expect(res.body).toHaveProperty('emailVerification');
    expect(res.body).toHaveProperty('passwordResetEmail');
  });

  it('renders the verification e-mail with a single-use link to the storefront', async () => {
    await register('asha@example.com');
    const { renderEmail } = await import('../src/notifications/templates');
    const n = await ctx.prisma.notification.findFirstOrThrow({
      where: { template: 'email_verification' },
    });
    expect(n.toEmail).toBe('asha@example.com');
    const mail = renderEmail('email_verification', n.payload as never);
    expect(mail.subject).toContain('Confirm');
    expect(mail.html).toContain('/account/verify-email?token=');
    expect(mail.html).toContain('Confirm email address');
  });

  /** Signed-in purchase by an existing session; returns the order number. */
  async function orderAsCustomerWithToken(token: string) {
    await addToBag(ctx, fx.variants.M, 1, { token });
    const res = await placeOrder(
      ctx,
      { token },
      { contact: { email: 'asha@example.com', phone: ADDRESS.phone } },
    );
    expect(res.status).toBe(201);
    return res.body.orderNumber as string;
  }
});
