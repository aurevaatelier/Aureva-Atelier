import {
  auth,
  createAdmin,
  createCtx,
  orderAsCustomer,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Admin order management', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;
  let support: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
    manager = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
    support = await createAdmin(ctx, 'support@example.com', 'SUPPORT');
  });

  const patch = (token: string, id: string, status: string, extra: Record<string, unknown> = {}) =>
    ctx
      .http()
      .patch(`/api/v1/admin/orders/${id}/status`)
      .set(auth(token))
      .send({ status, ...extra });

  describe('access control', () => {
    it('rejects anonymous requests', async () => {
      await ctx.http().get('/api/v1/admin/orders').expect(401);
      await ctx.http().get('/api/v1/admin/orders/export').expect(401);
    });

    it('rejects customer tokens on every admin order route', async () => {
      const c = await registerCustomer(ctx, 'c@example.com');
      await ctx.http().get('/api/v1/admin/orders').set(auth(c.token)).expect(403);
      await ctx.http().get('/api/v1/admin/orders/x').set(auth(c.token)).expect(403);
      await ctx
        .http()
        .patch('/api/v1/admin/orders/x/status')
        .set(auth(c.token))
        .send({ status: 'PROCESSING' })
        .expect(403);
      await ctx
        .http()
        .post('/api/v1/admin/orders/x/cancel')
        .set(auth(c.token))
        .send({ reason: 'abc' })
        .expect(403);
      await ctx.http().get('/api/v1/admin/orders/export').set(auth(c.token)).expect(403);
    });

    it('rejects a deactivated admin immediately', async () => {
      await ctx.prisma.adminUser.updateMany({
        where: { email: 'manager@example.com' },
        data: { isActive: false },
      });
      await ctx.http().get('/api/v1/admin/orders').set(auth(manager)).expect(403);
    });

    it('lets SUPPORT read and add notes, but not change, cancel or export', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx.http().get('/api/v1/admin/orders').set(auth(support)).expect(200);
      await ctx.http().get(`/api/v1/admin/orders/${o.order.id}`).set(auth(support)).expect(200);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/notes`)
        .set(auth(support))
        .send({ body: 'Called customer' })
        .expect(201);
      await patch(support, o.order.id, 'PROCESSING').expect(403);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/cancel`)
        .set(auth(support))
        .send({ reason: 'no' })
        .expect(403);
      await ctx.http().get('/api/v1/admin/orders/export').set(auth(support)).expect(403);
      expect((await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } })).status).toBe(
        'CONFIRMED',
      );
    });
  });

  describe('status management', () => {
    it('walks an order through the full lifecycle, recording history, shipment, payment and e-mail', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await patch(manager, o.order.id, 'PROCESSING').expect(200);
      await patch(manager, o.order.id, 'PACKED').expect(200);
      const shipped = await patch(manager, o.order.id, 'SHIPPED', {
        carrier: 'BlueDart',
        trackingNumber: 'BD1',
        trackingUrl: 'https://track.example.com/BD1',
      });
      expect(shipped.status).toBe(200);
      expect(shipped.body.shipment).toMatchObject({
        carrier: 'BlueDart',
        trackingNumber: 'BD1',
        status: 'IN_TRANSIT',
      });
      await patch(manager, o.order.id, 'OUT_FOR_DELIVERY').expect(200);
      const delivered = await patch(manager, o.order.id, 'DELIVERED');
      expect(delivered.body).toMatchObject({
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        allowedTransitions: ['RETURN_REQUESTED'],
      });
      expect(delivered.body.deliveredAt).not.toBeNull();

      const hist = await ctx.prisma.orderStatusHistory.findMany({
        where: { orderId: o.order.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(hist.map((h) => h.toStatus)).toEqual([
        'CONFIRMED',
        'PROCESSING',
        'PACKED',
        'SHIPPED',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
      ]);
      expect(hist.slice(1).every((h) => h.actorType === 'ADMIN')).toBe(true);

      const mails = (await ctx.prisma.notification.findMany({ where: { orderId: o.order.id } }))
        .map((n) => n.template)
        .sort();
      // Delivery also invites the (registered) customer to review what they received.
      expect(mails).toEqual([
        'order_delivered',
        'order_out_for_delivery',
        'order_placed',
        'order_processing',
        'order_shipped',
        'review_invitation',
      ]);
      const audits = await ctx.prisma.auditLog.count({
        where: { entityId: o.order.id, action: 'order.status' },
      });
      expect(audits).toBe(5);
    });

    it.each([
      ['skipping steps (CONFIRMED -> DELIVERED)', 'DELIVERED'],
      ['skipping steps (CONFIRMED -> SHIPPED)', 'SHIPPED'],
      ['going to the status it is already in', 'CONFIRMED'],
      ['going to PENDING', 'PENDING'],
      ['marking it RETURNED without a return', 'RETURNED'],
    ])('rejects an invalid transition: %s', async (_l, target) => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      const res = await patch(manager, o.order.id, target);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_TRANSITION');
      expect((await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } })).status).toBe(
        'CONFIRMED',
      );
    });

    it("does not let admin raise a return on the customer's behalf", async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      expect((await patch(manager, o.order.id, 'RETURN_REQUESTED')).status).toBe(409);
    });

    it('rejects unknown statuses (400) and missing orders (404)', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await patch(manager, o.order.id, 'TELEPORTED').expect(400);
      await patch(manager, 'does-not-exist', 'PROCESSING').expect(404);
    });

    it('cannot move out of a terminal status', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/cancel`)
        .set(auth(manager))
        .send({ reason: 'Out of fabric' })
        .expect(201);
      for (const s of ['CONFIRMED', 'PROCESSING', 'DELIVERED']) {
        expect((await patch(manager, o.order.id, s)).status).toBe(409);
      }
    });
  });

  describe('cancellation by admin', () => {
    it('cancels with a reason: restores stock, audit-logs, e-mails', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S, 2);
      const res = await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/cancel`)
        .set(auth(manager))
        .send({ reason: 'Out of fabric' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Out of fabric' });
      expect(
        (await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } }))
          .quantity,
      ).toBe(5);
      expect(
        await ctx.prisma.auditLog.count({
          where: { entityId: o.order.id, action: 'order.cancel' },
        }),
      ).toBe(1);
      expect(
        (await ctx.prisma.notification.findMany({ where: { orderId: o.order.id } })).map(
          (n) => n.template,
        ),
      ).toContain('order_cancelled');
    });

    it('requires a reason, and works through the status endpoint too', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/cancel`)
        .set(auth(manager))
        .send({})
        .expect(400);
      expect((await patch(manager, o.order.id, 'CANCELLED')).status).toBe(400);
      expect(
        (await patch(manager, o.order.id, 'CANCELLED', { reason: 'Customer called' })).status,
      ).toBe(200);
    });

    it('refuses once the order has shipped', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      for (const s of ['PROCESSING', 'PACKED', 'SHIPPED'])
        await patch(manager, o.order.id, s).expect(200);
      const res = await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/cancel`)
        .set(auth(manager))
        .send({ reason: 'too late' });
      expect(res.status).toBe(409);
      expect(
        (await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } }))
          .quantity,
      ).toBe(4);
    });
  });

  describe('listing, search and notes', () => {
    it('searches by order number, filters by status/payment/date, and paginates', async () => {
      const a = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
      const b = await orderAsCustomer(ctx, 'b@example.com', fx.variants.S);
      await patch(manager, b.order.id, 'PROCESSING').expect(200);
      const get = (qs: string) => ctx.http().get(`/api/v1/admin/orders?${qs}`).set(auth(manager));

      expect((await get('')).body.total).toBe(2);
      expect(
        (await get(`q=${a.orderNumber}`)).body.items.map(
          (i: { orderNumber: string }) => i.orderNumber,
        ),
      ).toEqual([a.orderNumber]);
      expect((await get('q=asha@')).body.total).toBe(2); // e-mail search, case-insensitive
      expect((await get(`q=${b.orderNumber.slice(-6)}`)).body.total).toBe(1); // partial order number
      expect((await get('q=9876543210')).body.total).toBe(2); // phone
      expect((await get('status=PROCESSING')).body.items[0].orderNumber).toBe(b.orderNumber);
      expect((await get('status=CANCELLED')).body.total).toBe(0);
      expect((await get('paymentStatus=PENDING')).body.total).toBe(2);
      expect((await get('paymentStatus=PAID')).body.total).toBe(0);
      const today = new Date().toISOString().slice(0, 10);
      expect((await get(`from=${today}&to=${today}`)).body.total).toBe(2);
      expect((await get('from=2000-01-01&to=2000-01-02')).body.total).toBe(0);
      const page = await get('pageSize=1&page=2');
      expect(page.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(page.body.items).toHaveLength(1);
      expect((await get('status=NOPE')).status).toBe(400);
    });

    it('shows customer, items, delivery details, notes and stock in the detail view', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/notes`)
        .set(auth(manager))
        .send({ body: 'Gift wrap please' })
        .expect(201);
      const res = await ctx.http().get(`/api/v1/admin/orders/${o.order.id}`).set(auth(manager));
      expect(res.body).toMatchObject({ email: 'asha@example.com', userId: o.userId });
      expect(res.body.address).toMatchObject({ city: 'Lucknow', pincode: '226001' });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.notes[0]).toMatchObject({ body: 'Gift wrap please', by: 'Admin MANAGER' });
      expect(res.body.inventory[0]).toMatchObject({ reservation: 'COMMITTED' });
      expect(res.body.allowedTransitions).toEqual(['PROCESSING', 'CANCELLED']);
      // the customer never sees internal notes
      const mine = await ctx.http().get(`/api/v1/orders/${o.order.id}`).set(auth(o.token));
      expect(JSON.stringify(mine.body)).not.toContain('Gift wrap');
    });

    it('rejects empty notes', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx
        .http()
        .post(`/api/v1/admin/orders/${o.order.id}/notes`)
        .set(auth(manager))
        .send({ body: '  ' })
        .expect(400);
    });
  });

  describe('CSV export', () => {
    it('exports matching orders as CSV and audit-logs the export', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      const res = await ctx
        .http()
        .get('/api/v1/admin/orders/export?status=CONFIRMED')
        .set(auth(manager));
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(/attachment/);
      const lines = res.text.trim().split('\r\n');
      expect(lines[0]).toContain('Order number');
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain(o.orderNumber);
      expect(lines[1]).toContain('2050.00');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'order.export' } })).toBe(1);
    });

    it('neutralises spreadsheet formulas in customer-supplied text', async () => {
      const o = await orderAsCustomer(ctx, 'c@example.com', fx.variants.S);
      await ctx.prisma.address.update({
        where: { id: o.order.shippingAddressId },
        data: { fullName: '=HYPERLINK("http://evil","x")' },
      });
      const res = await ctx.http().get('/api/v1/admin/orders/export').set(auth(manager));
      expect(res.text).not.toMatch(/,=HYPERLINK/);
      expect(res.text).toContain(`'=HYPERLINK`);
    });
  });
});
