import {
  addToBag,
  auth,
  createAdmin,
  createCtx,
  orderAsCustomer,
  placeOrder,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Orders: customer access, cancellation, returns, refunds, e-mail', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let admin: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
    ctx.mail.sent = [];
    ctx.mail.failNext = 0;
    admin = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
  });

  const setStatus = (orderId: string, status: string, extra: Record<string, unknown> = {}) =>
    ctx.http().patch(`/api/v1/admin/orders/${orderId}/status`).set(auth(admin)).send({ status, ...extra });

  /** Drives an order through to DELIVERED using the real admin endpoints. */
  async function deliver(orderId: string) {
    for (const s of ['PROCESSING', 'PACKED']) await setStatus(orderId, s).expect(200);
    await setStatus(orderId, 'SHIPPED', { carrier: 'BlueDart', trackingNumber: 'BD123' }).expect(200);
    await setStatus(orderId, 'OUT_FOR_DELIVERY').expect(200);
    await setStatus(orderId, 'DELIVERED').expect(200);
  }

  describe('viewing and ownership', () => {
    it('returns order details to the owner, with a timeline and permitted actions', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S, 2);
      const res = await ctx.http().get(`/api/v1/orders/${o.order.id}`).set(auth(o.token));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        orderNumber: o.orderNumber,
        status: 'CONFIRMED',
        paymentStatus: 'PENDING',
        canCancel: true,
        canReturn: false,
      });
      expect(res.body.items[0]).toMatchObject({ sku: 'TD-BLU-S', quantity: 2 });
      expect(res.body.address).toMatchObject({ landmark: 'Near the park' });
      expect(res.body.timeline).toHaveLength(1);
      expect(res.body.notes).toBeUndefined(); // internal notes never reach customers
    });

    it('also resolves by order number', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await ctx.http().get(`/api/v1/orders/${o.orderNumber}`).set(auth(o.token)).expect(200);
    });

    it('lists only my orders', async () => {
      const a = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await orderAsCustomer(ctx, 'b@example.com', fx.variants.S);
      const res = await ctx.http().get('/api/v1/orders').set(auth(a.token));
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].orderNumber).toBe(a.orderNumber);
    });

    it("hides another customer's order (404) on every route", async () => {
      const a = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const b = await registerCustomer(ctx, 'b@example.com');
      const id = a.order.id;
      await ctx.http().get(`/api/v1/orders/${id}`).set(auth(b.token)).expect(404);
      await ctx.http().get(`/api/v1/orders/${id}/history`).set(auth(b.token)).expect(404);
      await ctx.http().get(`/api/v1/orders/${id}/return`).set(auth(b.token)).expect(404);
      await ctx.http().post(`/api/v1/orders/${id}/cancel`).set(auth(b.token)).send({ reason: 'not mine' }).expect(404);
      await ctx.http().post(`/api/v1/orders/${id}/return`).set(auth(b.token)).send({ reason: 'not mine' }).expect(404);
      expect((await ctx.prisma.order.findUniqueOrThrow({ where: { id } })).status).toBe('CONFIRMED');
    });

    it('requires sign-in to list orders, and refuses admin tokens on customer routes', async () => {
      await ctx.http().get('/api/v1/orders').expect(401);
      await ctx.http().get('/api/v1/orders').set(auth(admin)).expect(403);
    });

    it('lets a guest open their confirmation with the secret token only', async () => {
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const placed = await placeOrder(ctx, { cartToken: bag.cartToken });
      const n = placed.body.orderNumber;
      await ctx.http().get(`/api/v1/orders/${n}?token=${placed.body.accessToken}`).expect(200);
      await ctx.http().get(`/api/v1/orders/${n}`).expect(404);
      await ctx.http().get(`/api/v1/orders/${n}?token=wrong`).expect(404);
    });

    it('returns the status history', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const res = await ctx.http().get(`/api/v1/orders/${o.order.id}/history`).set(auth(o.token));
      expect(res.status).toBe(200);
      expect(res.body.items.map((i: { status: string }) => i.status)).toEqual(['CONFIRMED']);
    });
  });

  describe('cancellation', () => {
    it('cancels, restores stock once, gives the coupon back and records everything', async () => {
      await ctx.prisma.coupon.create({ data: { code: 'SAVE10', discountType: 'PERCENTAGE', discountValue: 10, perUserLimit: 1 } });
      const c = await registerCustomer(ctx, 'a@example.com');
      await addToBag(ctx, fx.variants.S, 2, { token: c.token });
      await ctx.http().post('/api/v1/cart/coupon').set(auth(c.token)).send({ code: 'SAVE10' }).expect(201);
      const placed = await placeOrder(ctx, { token: c.token }).expect(201);
      const order = await ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: placed.body.orderNumber } });
      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(3);

      const res = await ctx.http().post(`/api/v1/orders/${order.id}/cancel`).set(auth(c.token)).send({ reason: 'Changed my mind' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Changed my mind', canCancel: false });

      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(5);
      const ledger = await ctx.prisma.inventoryTransaction.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
      expect(ledger.map((l) => [l.type, l.delta])).toEqual([['SALE', -2], ['CANCEL_RESTOCK', 2]]);
      expect((await ctx.prisma.coupon.findUniqueOrThrow({ where: { code: 'SAVE10' } })).usedCount).toBe(0);
      expect((await ctx.prisma.couponUsage.findFirstOrThrow({ where: { orderId: order.id } })).releasedAt).not.toBeNull();
      expect((await ctx.prisma.inventoryReservation.findMany({ where: { orderId: order.id } })).map((r) => r.status)).toEqual(['RELEASED']);
      const hist = await ctx.prisma.orderStatusHistory.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
      expect(hist.map((h) => h.toStatus)).toEqual(['CONFIRMED', 'CANCELLED']);
      expect(hist[1]).toMatchObject({ actorType: 'CUSTOMER', actorId: c.userId, reason: 'Changed my mind' });
      expect((await ctx.prisma.payment.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe('FAILED');
      // an unpaid COD order has nothing to refund
      expect(await ctx.prisma.refund.count({ where: { orderId: order.id } })).toBe(0);
      const templates = (await ctx.prisma.notification.findMany({ where: { orderId: order.id } })).map((n) => n.template).sort();
      expect(templates).toEqual(['order_cancelled', 'order_placed']);
    });

    it('cannot be cancelled twice (and never restocks twice)', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'first' }).expect(200);
      const again = await ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'second' });
      expect(again.status).toBe(409);
      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(5);
    });

    it('survives two simultaneous cancel requests: one wins, stock restored once', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const r = await Promise.all([
        ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'one' }),
        ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'two' }),
      ]);
      expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(5);
    });

    it('requires a reason', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({}).expect(400);
    });

    it('is refused once the order is packed or shipped', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await setStatus(o.order.id, 'PROCESSING').expect(200);
      await setStatus(o.order.id, 'PACKED').expect(200);
      const res = await ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'too late' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('NOT_CANCELLABLE');
      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(4);
    });

    it('opens a refund (REQUESTED, never auto-completed) when a paid order is cancelled', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await ctx.prisma.payment.updateMany({ where: { orderId: o.order.id }, data: { status: 'PAID', paidAt: new Date(), method: 'UPI' } });
      await ctx.http().post(`/api/v1/orders/${o.order.id}/cancel`).set(auth(o.token)).send({ reason: 'oops' }).expect(200);
      const refunds = await ctx.prisma.refund.findMany({ where: { orderId: o.order.id } });
      expect(refunds).toHaveLength(1);
      expect(refunds[0]).toMatchObject({ status: 'REQUESTED', amount: 205000, completedAt: null, providerRefundId: null });
      // payment stays PAID until the provider confirms the money moved
      expect((await ctx.prisma.payment.findFirstOrThrow({ where: { orderId: o.order.id } })).status).toBe('PAID');
      const templates = (await ctx.prisma.notification.findMany({ where: { orderId: o.order.id } })).map((n) => n.template);
      expect(templates).toContain('refund_initiated');
      expect(templates).not.toContain('refund_completed');
    });
  });

  describe('returns and refunds', () => {
    it('runs the full return flow: request, approve, receive (restock), refund confirmed by provider', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S, 1);
      await deliver(o.order.id);
      // cash on delivery is collected at the door
      expect((await ctx.prisma.payment.findFirstOrThrow({ where: { orderId: o.order.id } })).status).toBe('PAID');

      const req = await ctx.http().post(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).send({ reason: 'Wrong size', details: 'Too tight' });
      expect(req.status).toBe(201);
      expect(req.body).toMatchObject({ status: 'RETURN_REQUESTED', canReturn: false });
      expect(req.body.returnRequest).toMatchObject({ status: 'REQUESTED', reason: 'Wrong size' });
      await ctx.http().get(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).expect(200);

      // a second request while one is open is refused
      await ctx.http().post(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).send({ reason: 'again' }).expect(409);

      const decided = await ctx.http().post(`/api/v1/admin/orders/${o.order.id}/return-decision`).set(auth(admin)).send({ decision: 'APPROVE', adminNote: 'OK' });
      expect(decided.status).toBe(201);
      expect(decided.body.status).toBe('RETURN_APPROVED');

      // goods come back: stock returns to the shelf, a refund is opened but NOT completed
      const stockBefore = (await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity;
      const back = await setStatus(o.order.id, 'RETURNED').expect(200);
      expect(back.body.status).toBe('RETURNED');
      expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } })).quantity).toBe(stockBefore + 1);
      const refund = await ctx.prisma.refund.findFirstOrThrow({ where: { orderId: o.order.id } });
      expect(refund).toMatchObject({ status: 'REQUESTED', amount: 205000 });
      expect((await ctx.prisma.returnRequest.findFirstOrThrow({ where: { orderId: o.order.id } })).status).toBe('RECEIVED');

      // only the provider confirmation completes it
      const done = await ctx.http().post(`/api/v1/admin/orders/${o.order.id}/refunds/${refund.id}/confirm`).set(auth(admin)).send({ providerRefundId: 'rfnd_ABC123' });
      expect(done.status).toBe(201);
      expect(done.body.refunds[0]).toMatchObject({ status: 'COMPLETED' });
      expect((await ctx.prisma.payment.findFirstOrThrow({ where: { orderId: o.order.id } })).status).toBe('REFUNDED');
      // and it cannot be confirmed twice, or with a reused reference
      await ctx.http().post(`/api/v1/admin/orders/${o.order.id}/refunds/${refund.id}/confirm`).set(auth(admin)).send({ providerRefundId: 'rfnd_OTHER1' }).expect(409);

      const templates = (await ctx.prisma.notification.findMany({ where: { orderId: o.order.id } })).map((n) => n.template);
      expect(templates).toEqual(expect.arrayContaining(['return_requested', 'refund_initiated', 'refund_completed', 'order_delivered', 'order_shipped']));
    });

    it('lets admin reject a return', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await deliver(o.order.id);
      await ctx.http().post(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).send({ reason: 'Changed mind' }).expect(201);
      const res = await ctx.http().post(`/api/v1/admin/orders/${o.order.id}/return-decision`).set(auth(admin)).send({ decision: 'REJECT', adminNote: 'Worn' });
      expect(res.body.status).toBe('RETURN_REJECTED');
      expect(res.body.returnRequest).toMatchObject({ status: 'REJECTED', adminNote: 'Worn' });
      expect(await ctx.prisma.refund.count()).toBe(0);
    });

    it('refuses a return before delivery', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const res = await ctx.http().post(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).send({ reason: 'early' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('NOT_RETURNABLE');
    });

    it('refuses a return after the window closes', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      await deliver(o.order.id);
      await ctx.prisma.order.update({ where: { id: o.order.id }, data: { deliveredAt: new Date(Date.now() - 30 * 86_400_000) } });
      const res = await ctx.http().post(`/api/v1/orders/${o.order.id}/return`).set(auth(o.token)).send({ reason: 'late' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('RETURN_WINDOW_CLOSED');
    });
  });

  describe('e-mail outbox', () => {
    it('sends queued mail with branded content', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const svc = ctx.app.get((await import('../src/notifications/notification.service')).NotificationService);
      const r = await svc.processDue();
      expect(r).toEqual({ sent: 1, failed: 0 });
      expect(ctx.mail.sent).toHaveLength(1);
      expect(ctx.mail.sent[0]).toMatchObject({ to: 'asha@example.com' });
      expect(ctx.mail.sent[0]!.subject).toContain(o.orderNumber);
      expect(ctx.mail.sent[0]!.html).toContain('Aureva Atelier');
      expect(ctx.mail.sent[0]!.html).toContain('Test Dress in Blue');
    });

    it('retries with back-off after a provider failure, and the order is unaffected', async () => {
      ctx.mail.failNext = 1;
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const svc = ctx.app.get((await import('../src/notifications/notification.service')).NotificationService);
      const t0 = new Date();
      expect(await svc.processDue(t0)).toEqual({ sent: 0, failed: 1 });
      const n = await ctx.prisma.notification.findFirstOrThrow({ where: { orderId: o.order.id } });
      expect(n).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'provider down' });
      expect(n.nextAttemptAt.getTime()).toBeGreaterThan(t0.getTime());
      // not due yet
      expect(await svc.processDue(t0)).toEqual({ sent: 0, failed: 0 });
      // due later: succeeds
      expect(await svc.processDue(new Date(t0.getTime() + 10 * 60_000))).toEqual({ sent: 1, failed: 0 });
      expect((await ctx.prisma.notification.findFirstOrThrow({ where: { orderId: o.order.id } })).status).toBe('SENT');
      expect((await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } })).status).toBe('CONFIRMED');
    });

    it('gives up after the maximum number of attempts', async () => {
      ctx.mail.failNext = 100;
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const svc = ctx.app.get((await import('../src/notifications/notification.service')).NotificationService);
      let now = new Date();
      for (let i = 0; i < 6; i++) {
        await svc.processDue(now);
        now = new Date(now.getTime() + 2 * 3_600_000);
      }
      const n = await ctx.prisma.notification.findFirstOrThrow({ where: { orderId: o.order.id } });
      expect(n).toMatchObject({ status: 'FAILED', attempts: 6 });
    });
  });
});
