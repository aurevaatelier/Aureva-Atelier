import {
  ADDRESS,
  addToBag,
  auth,
  createCtx,
  newKey,
  orderAsCustomer,
  placeOrder,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Checkout', () => {
  let ctx: TestCtx;
  let fx: Fixture;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
  });

  it('places an order: server-priced, stock committed, ledger + history + e-mail recorded', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 2);
    const res = await placeOrder(ctx, { cartToken: bag.cartToken });
    expect(res.status).toBe(201);
    expect(res.body.orderNumber).toMatch(/^AA-\d{4}-\d{6}$/);

    const order = await ctx.prisma.order.findUniqueOrThrow({
      where: { orderNumber: res.body.orderNumber },
      include: { items: true, shippingAddress: true, history: true, payments: true, reservations: true },
    });
    // 2 x Rs 2,000 = Rs 4,000 -> over the Rs 3,000 threshold, so shipping is free.
    expect(order.subtotal).toBe(400000);
    expect(order.shippingTotal).toBe(0);
    expect(order.taxTotal).toBe(0);
    expect(order.grandTotal).toBe(400000);
    expect(order.status).toBe('CONFIRMED');
    expect(order.items[0]).toMatchObject({ productName: 'Test Dress in Blue', sku: 'TD-BLU-S', unitPrice: 200000, quantity: 2 });
    expect(order.shippingAddress).toMatchObject({ landmark: 'Near the park', pincode: '226001', userId: null });
    expect(order.payments[0]).toMatchObject({ method: 'COD', status: 'PENDING', amount: 400000 });
    expect(order.history).toHaveLength(1);
    expect(order.reservations[0]).toMatchObject({ status: 'COMMITTED', quantity: 2 });

    const inv = await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } });
    expect(inv.quantity).toBe(3);
    const tx = await ctx.prisma.inventoryTransaction.findMany({ where: { orderId: order.id } });
    expect(tx).toEqual([expect.objectContaining({ type: 'SALE', delta: -2, balance: 3 })]);

    const mail = await ctx.prisma.notification.findMany({ where: { orderId: order.id } });
    expect(mail).toEqual([expect.objectContaining({ template: 'order_placed', status: 'PENDING' })]);
  });

  it('charges shipping below the free threshold', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const res = await placeOrder(ctx, { cartToken: bag.cartToken });
    const order = await ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.orderNumber } });
    expect(order.shippingTotal).toBe(5000);
    expect(order.grandTotal).toBe(205000);
  });

  it('ignores prices and totals sent by the client', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const res = await placeOrder(ctx, { cartToken: bag.cartToken }, { grandTotal: 1, subtotal: 1, unitPrice: 1, shipping: 0, discount: 999999 });
    expect(res.status).toBe(201);
    const order = await ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.orderNumber } });
    expect(order.grandTotal).toBe(205000);
    expect(order.discountTotal).toBe(0);
  });

  it('rejects an order with no address', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const res = await placeOrder(ctx, { cartToken: bag.cartToken }, { address: undefined });
    expect(res.status).toBe(400);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it.each([
    ['PIN code', { pincode: '012345' }],
    ['PIN code length', { pincode: '2260' }],
    ['mobile number', { phone: '1234567890' }],
    ['required field', { houseNumber: '' }],
    ['state', { state: 'Atlantis' }],
  ])('rejects an invalid %s', async (_label, patch) => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const res = await placeOrder(ctx, { cartToken: bag.cartToken }, { address: { ...ADDRESS, ...patch } });
    expect(res.status).toBe(400);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('rejects checkout with an empty bag', async () => {
    const res = await placeOrder(ctx, { cartToken: 'nonexistent-token' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CART_EMPTY');
  });

  it('refuses to buy more than is in stock', async () => {
    // Size M has a single unit.
    const tooMany = await addToBag(ctx, fx.variants.M, 2);
    expect(tooMany.status).toBeGreaterThanOrEqual(400);
  });

  it('rejects the order when stock vanished after the item was bagged', async () => {
    const bag = await addToBag(ctx, fx.variants.M, 1);
    expect(bag.status).toBeLessThan(300);
    await ctx.prisma.inventory.update({ where: { variantId: fx.variants.M }, data: { quantity: 0 } });
    const res = await placeOrder(ctx, { cartToken: bag.cartToken });
    expect(res.status).toBe(409);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('is idempotent: the same key twice yields one order and one stock deduction', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const key = newKey();
    const a = await placeOrder(ctx, { cartToken: bag.cartToken }, { idempotencyKey: key });
    const b = await placeOrder(ctx, { cartToken: bag.cartToken }, { idempotencyKey: key });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.orderNumber).toBe(a.body.orderNumber);
    expect(await ctx.prisma.order.count()).toBe(1);
    const inv = await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } });
    expect(inv.quantity).toBe(4);
  });

  it('is idempotent under a simultaneous double submit', async () => {
    const bag = await addToBag(ctx, fx.variants.S, 1);
    const key = newKey();
    const [a, b] = await Promise.all([
      placeOrder(ctx, { cartToken: bag.cartToken }, { idempotencyKey: key }),
      placeOrder(ctx, { cartToken: bag.cartToken }, { idempotencyKey: key }),
    ]);
    expect([a.status, b.status].every((s) => s === 201 || s === 409)).toBe(true);
    expect(await ctx.prisma.order.count()).toBe(1);
    const inv = await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } });
    expect(inv.quantity).toBe(4);
  });

  describe('quote & validate', () => {
    it('quote returns server totals', async () => {
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await ctx.http().post('/api/v1/checkout/quote').set('X-Cart-Token', bag.cartToken!).send({ address: ADDRESS });
      expect(res.status).toBe(200);
      expect(res.body.cart.subtotal).toBe(200000);
      expect(res.body.cart.total).toBe(205000);
      expect(res.body.serviceable).toBe(true);
    });

    it('validate lists what blocks checkout, changing nothing', async () => {
      const res = await ctx.http().post('/api/v1/checkout/validate').send({});
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(res.body.issues.join(' ')).toMatch(/bag is empty/i);
      expect(await ctx.prisma.order.count()).toBe(0);
    });

    it('validate rejects a malformed address', async () => {
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await ctx.http().post('/api/v1/checkout/validate').set('X-Cart-Token', bag.cartToken!).send({ address: { ...ADDRESS, pincode: 'abc' } });
      expect(res.status).toBe(400);
    });
  });

  describe('coupons', () => {
    const mk = (over: Record<string, unknown> = {}) =>
      ctx.prisma.coupon.create({
        data: { code: 'SAVE10', discountType: 'PERCENTAGE', discountValue: 10, ...over } as never,
      });
    const apply = (cartToken: string | undefined, code: string, token?: string) => {
      const r = ctx.http().post('/api/v1/cart/coupon');
      if (cartToken) r.set('X-Cart-Token', cartToken);
      if (token) r.set(auth(token));
      return r.send({ code });
    };

    it('applies a percentage coupon and charges the discounted total', async () => {
      await mk();
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const applied = await apply(bag.cartToken, 'save10');
      expect(applied.status).toBe(201);
      expect(applied.body.discount).toBe(20000);
      const res = await placeOrder(ctx, { cartToken: bag.cartToken });
      const order = await ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.orderNumber } });
      expect(order).toMatchObject({ discountTotal: 20000, couponCode: 'SAVE10', grandTotal: 185000 });
      expect(await ctx.prisma.couponUsage.count({ where: { orderId: order.id } })).toBe(1);
      expect((await ctx.prisma.coupon.findUniqueOrThrow({ where: { code: 'SAVE10' } })).usedCount).toBe(1);
    });

    it('caps a percentage coupon at maxDiscount', async () => {
      await mk({ maxDiscount: 5000 });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      expect((await apply(bag.cartToken, 'SAVE10')).body.discount).toBe(5000);
    });

    it('applies a fixed coupon', async () => {
      await mk({ discountType: 'FIXED', discountValue: 30000 });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      expect((await apply(bag.cartToken, 'SAVE10')).body.discount).toBe(30000);
    });

    it('rejects an unknown code', async () => {
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await apply(bag.cartToken, 'NOPE');
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/not valid/i);
    });

    it('rejects an expired coupon', async () => {
      await mk({ expiresAt: new Date(Date.now() - 1000) });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await apply(bag.cartToken, 'SAVE10');
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/expired/i);
    });

    it('rejects an inactive coupon', async () => {
      await mk({ isActive: false });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      expect((await apply(bag.cartToken, 'SAVE10')).status).toBe(422);
    });

    it('enforces the minimum order value', async () => {
      await mk({ minOrderAmount: 500000 });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await apply(bag.cartToken, 'SAVE10');
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/more to use this coupon/i);
    });

    it('enforces the total usage limit', async () => {
      await mk({ usageLimit: 1, usedCount: 1 });
      const bag = await addToBag(ctx, fx.variants.S, 1);
      const res = await apply(bag.cartToken, 'SAVE10');
      expect(res.status).toBe(422);
      expect(res.body.message).toMatch(/usage limit/i);
    });

    it('enforces the per-customer limit', async () => {
      await mk({ perUserLimit: 1 });
      const c = await registerCustomer(ctx, 'repeat@example.com');
      await addToBag(ctx, fx.variants.S, 1, { token: c.token });
      expect((await apply(undefined, 'SAVE10', c.token)).status).toBe(201);
      expect((await placeOrder(ctx, { token: c.token })).status).toBe(201);
      await addToBag(ctx, fx.variants.S, 1, { token: c.token });
      const again = await apply(undefined, 'SAVE10', c.token);
      expect(again.status).toBe(422);
      expect(again.body.message).toMatch(/already used/i);
    });

    it('cannot be claimed past its limit by two simultaneous orders', async () => {
      await mk({ usageLimit: 1 });
      const bags = await Promise.all([addToBag(ctx, fx.variants.S, 1), addToBag(ctx, fx.variants.S, 1)]);
      for (const b of bags) await apply(b.cartToken, 'SAVE10');
      const results = await Promise.all(bags.map((b) => placeOrder(ctx, { cartToken: b.cartToken })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect((await ctx.prisma.coupon.findUniqueOrThrow({ where: { code: 'SAVE10' } })).usedCount).toBe(1);
    });
  });

  it('keeps old orders unchanged when the product is edited afterwards', async () => {
    const { order } = await orderAsCustomer(ctx, 'snap@example.com', fx.variants.S);
    await ctx.prisma.product.update({ where: { id: fx.productId }, data: { name: 'Renamed', basePrice: 999 } });
    await ctx.prisma.productVariant.update({ where: { id: fx.variants.S }, data: { sku: 'NEW-SKU' } });
    const items = await ctx.prisma.orderItem.findMany({ where: { orderId: order.id } });
    expect(items[0]).toMatchObject({ sku: 'TD-BLU-S', unitPrice: 200000 });
  });
});
