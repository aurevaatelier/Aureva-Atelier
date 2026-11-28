/**
 * Homepage review reminders ("Your order has arrived!"). Orders are delivered through the real
 * admin API; time-based rules are checked by calling the service with a later "now".
 */
import type { ReviewReminderItem } from '@aureva/shared';
import { ReviewRemindersService } from '../src/reviews/review-reminders.service';
import { ReviewsService } from '../src/reviews/reviews.service';
import {
  addToBag,
  auth,
  createAdmin,
  createCtx,
  mintToken,
  orderAsCustomer,
  placeOrder,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

const HOUR = 3_600_000;

describe('Review reminders', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma, { S: 50, M: 50 });
    manager = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
  });

  const svc = () => ctx.app.get(ReviewRemindersService);
  const status = (orderId: string, s: string, extra: object = {}) =>
    ctx
      .http()
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set(auth(manager))
      .send({ status: s, ...extra })
      .expect(200);
  async function ship(orderId: string) {
    for (const s of ['PROCESSING', 'PACKED']) await status(orderId, s);
    await status(orderId, 'SHIPPED', { carrier: 'BlueDart', trackingNumber: 'BD1' });
  }
  async function deliver(orderId: string) {
    await ship(orderId);
    await status(orderId, 'DELIVERED');
  }
  const due = async (token: string) =>
    (await ctx.http().get('/api/v1/account/review-reminders').set(auth(token)).expect(200))
      .body as ReviewReminderItem[];
  const review = (token: string, productId = fx.productId, over: object = {}) =>
    ctx
      .http()
      .post(`/api/v1/products/${productId}/reviews`)
      .set(auth(token))
      .send({
        rating: 4,
        title: '',
        body: 'Lovely fabric and a beautiful fit.',
        photoIds: [],
        ...over,
      });

  async function secondProduct(name = 'Garden Kurta') {
    const p = await ctx.prisma.product.create({
      data: {
        name,
        slug: name.toLowerCase().replace(/\s+/g, '-'),
        status: 'ACTIVE',
        basePrice: 150000,
        categoryId: (await ctx.prisma.category.findFirstOrThrow()).id,
        images: { create: { url: '/products/garden-kurta.jpg', isPrimary: true } },
      },
    });
    const v = await ctx.prisma.productVariant.create({
      data: { productId: p.id, size: 'M', color: 'Ivory', sku: `${p.slug}-m`.toUpperCase() },
    });
    await ctx.prisma.inventory.create({ data: { variantId: v.id, quantity: 20 } });
    return { productId: p.id, variantId: v.id };
  }

  it('a delivered order makes the reminder due on the next visit, with only the popup fields', async () => {
    const c = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S);
    await deliver(c.order.id);
    const res = await ctx.http().get('/api/v1/account/review-reminders').set(auth(c.token));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const items = res.body as ReviewReminderItem[];
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0]!).sort()).toEqual(
      [
        'color',
        'deliveredAt',
        'id',
        'imageUrl',
        'productId',
        'productName',
        'productSlug',
        'size',
      ].sort(),
    );
    expect(items[0]).toMatchObject({ productId: fx.productId, color: 'Blue', size: 'S' });
    const json = JSON.stringify(items);
    for (const secret of ['a@example.com', c.orderNumber, 'MG Road', '9876543210'])
      expect(json).not.toContain(secret);
  });

  it('undelivered orders (pending, processing, shipped, cancelled) never trigger it', async () => {
    const shipped = await orderAsCustomer(ctx, 'ship@example.com', fx.variants.S);
    await ship(shipped.order.id);
    expect(await due(shipped.token)).toEqual([]);
    const placed = await orderAsCustomer(ctx, 'new@example.com', fx.variants.S);
    expect(await due(placed.token)).toEqual([]);
    const cancelled = await orderAsCustomer(ctx, 'cxl@example.com', fx.variants.S);
    await ctx
      .http()
      .post(`/api/v1/orders/${cancelled.order.id}/cancel`)
      .set(auth(cancelled.token))
      .send({ reason: 'Changed my mind' })
      .expect(200);
    expect(await due(cancelled.token)).toEqual([]);
    expect(await ctx.prisma.reviewReminder.count()).toBe(0);
  });

  it('guests and admins get nothing; customers cannot see or touch another customer’s reminder', async () => {
    await ctx.http().get('/api/v1/account/review-reminders').expect(401);
    await ctx.http().get('/api/v1/account/review-reminders').set(auth(manager)).expect(403);
    const a = await orderAsCustomer(ctx, 'owner@example.com', fx.variants.S);
    await deliver(a.order.id);
    const b = await registerCustomer(ctx, 'other@example.com');
    const [item] = await due(a.token);
    expect(await due(b.token)).toEqual([]);
    for (const path of ['shown', 'dismiss']) {
      await ctx
        .http()
        .post(`/api/v1/account/review-reminders/${item!.id}/${path}`)
        .set(auth(b.token))
        .expect(404);
    }
    const bulk = await ctx
      .http()
      .post('/api/v1/account/review-reminders/dismiss')
      .set(auth(b.token))
      .send({ ids: [item!.id] })
      .expect(200);
    expect(bulk.body).toEqual({ dismissed: 0 });
    // untouched
    expect(
      await ctx.prisma.reviewReminder.findUniqueOrThrow({ where: { id: item!.id } }),
    ).toMatchObject({
      shownCount: 0,
      dismissedAt: null,
    });
    expect(await due(a.token)).toHaveLength(1);
  });

  it('already reviewed products and pending reviews never trigger it', async () => {
    const c = await orderAsCustomer(ctx, 'rev@example.com', fx.variants.S);
    await deliver(c.order.id);
    await review(c.token).expect(201);
    expect(await due(c.token)).toEqual([]);

    // A review written before the reminder existed (or a legacy PENDING one) also stops it.
    const p = await orderAsCustomer(ctx, 'pend@example.com', fx.variants.S);
    await deliver(p.order.id);
    await ctx.prisma.review.create({
      data: {
        productId: fx.productId,
        userId: p.userId,
        rating: 3,
        body: 'Legacy pending review.',
        status: 'PENDING',
      },
    });
    expect(await due(p.token)).toEqual([]);
    expect(
      (await ctx.prisma.reviewReminder.findFirstOrThrow({ where: { userId: p.userId } }))
        .completedAt,
    ).not.toBeNull();

    // Reviewed before delivery of a second order of the same piece: no new reminder.
    await addToBag(ctx, fx.variants.M, 1, { token: c.token });
    const again = await placeOrder(ctx, { token: c.token });
    const o2 = await ctx.prisma.order.findUniqueOrThrow({
      where: { orderNumber: again.body.orderNumber },
    });
    await deliver(o2.id);
    expect(await due(c.token)).toEqual([]);
  });

  it('several delivered products are offered one by one; reviewing one leaves the others', async () => {
    const second = await secondProduct();
    const c = await registerCustomer(ctx, 'multi@example.com');
    await addToBag(ctx, fx.variants.S, 1, { token: c.token });
    await addToBag(ctx, second.variantId, 1, { token: c.token });
    const res = await placeOrder(ctx, { token: c.token });
    const order = await ctx.prisma.order.findUniqueOrThrow({
      where: { orderNumber: res.body.orderNumber },
    });
    await deliver(order.id);
    const items = await due(c.token);
    expect(items.map((i) => i.productId).sort()).toEqual([fx.productId, second.productId].sort());
    expect(items.find((i) => i.productId === second.productId)).toMatchObject({
      // the order line had no photo of its own, so the product's photo is used (never blank)
      imageUrl: '/products/garden-kurta.jpg',
      color: 'Ivory',
      size: 'M',
    });

    await review(c.token, second.productId, {
      rating: 1,
      body: 'The colour faded after one wash.',
    }).expect(201);
    expect((await due(c.token)).map((i) => i.productId)).toEqual([fx.productId]);
  });

  it('shown and Maybe Later respect the 72-hour cooldown, across devices', async () => {
    const c = await orderAsCustomer(ctx, 'later@example.com', fx.variants.S);
    await deliver(c.order.id);
    const phone = await mintToken(ctx, c.userId, 'later@example.com', 'user'); // a second session
    const [item] = await due(c.token);
    await ctx
      .http()
      .post(`/api/v1/account/review-reminders/${item!.id}/shown`)
      .set(auth(c.token))
      .expect(200);
    // a duplicate "shown" (double request) counts once
    const dup = await ctx
      .http()
      .post(`/api/v1/account/review-reminders/${item!.id}/shown`)
      .set(auth(c.token))
      .expect(200);
    expect(dup.body).toEqual({ counted: false });
    expect(await due(phone)).toEqual([]); // the other device does not show it again either

    await ctx
      .http()
      .post(`/api/v1/account/review-reminders/${item!.id}/dismiss`)
      .set(auth(phone))
      .expect(200);
    const row = await ctx.prisma.reviewReminder.findUniqueOrThrow({ where: { id: item!.id } });
    expect(row.shownCount).toBe(1);
    expect(row.dismissedAt).not.toBeNull();
    const now = row.dismissedAt!.getTime();
    expect(await svc().due(c.userId, new Date(now + 71 * HOUR))).toEqual([]);
    expect(await svc().due(c.userId, new Date(now + 73 * HOUR))).toHaveLength(1);
  });

  it('stops after three automatic reminders and after 30 days', async () => {
    const c = await orderAsCustomer(ctx, 'max@example.com', fx.variants.S);
    await deliver(c.order.id);
    const [item] = await due(c.token);
    let t = Date.now();
    for (let i = 0; i < 3; i++) {
      expect(await svc().due(c.userId, new Date(t))).toHaveLength(1);
      expect((await svc().shown(c.userId, item!.id, new Date(t))).counted).toBe(true);
      t += 73 * HOUR;
    }
    expect(await svc().due(c.userId, new Date(t))).toEqual([]);
    expect((await svc().shown(c.userId, item!.id, new Date(t))).counted).toBe(false);

    const late = await orderAsCustomer(ctx, 'late@example.com', fx.variants.S);
    await deliver(late.order.id);
    expect(await svc().due(late.userId, new Date(Date.now() + 29 * 24 * HOUR))).toHaveLength(1);
    expect(await svc().due(late.userId, new Date(Date.now() + 31 * 24 * HOUR))).toEqual([]);
    // ... while reviewing manually stays possible after reminders stop
    await review(late.token).expect(201);
  });

  it('repeated delivery events and repeat purchases never create duplicate reminders', async () => {
    const c = await orderAsCustomer(ctx, 'idem@example.com', fx.variants.S);
    await deliver(c.order.id);
    const reviews = ctx.app.get(ReviewsService);
    await ctx.prisma.$transaction(async (tx) => {
      await reviews.onOrderDelivered(tx, c.order.id);
      await reviews.onOrderDelivered(tx, c.order.id);
    });
    await addToBag(ctx, fx.variants.M, 1, { token: c.token });
    const again = await placeOrder(ctx, { token: c.token });
    const o2 = await ctx.prisma.order.findUniqueOrThrow({
      where: { orderNumber: again.body.orderNumber },
    });
    await deliver(o2.id);
    expect(await ctx.prisma.reviewReminder.count()).toBe(1);
    expect(
      await ctx.prisma.notification.count({
        where: { template: 'review_invitation', orderId: c.order.id },
      }),
    ).toBe(1);
    expect(await due(c.token)).toHaveLength(1);
  });

  it('validates the bulk dismiss payload', async () => {
    const c = await registerCustomer(ctx, 'v@example.com');
    for (const ids of [[], Array.from({ length: 21 }, (_, i) => `id${i}`), 'x'])
      await ctx
        .http()
        .post('/api/v1/account/review-reminders/dismiss')
        .set(auth(c.token))
        .send({ ids })
        .expect(400);
  });
});
