import { InventoryService } from '../src/orders/inventory.service';
import { MaintenanceService } from '../src/maintenance/maintenance.service';
import { addToBag, createCtx, orderAsCustomer, placeOrder, resetDb, seedCatalog } from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Inventory: concurrency, reservations, restoration', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let inv: InventoryService;

  beforeAll(async () => {
    ctx = await createCtx();
    inv = ctx.app.get(InventoryService, { strict: false });
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma, { S: 5, M: 1 });
  });

  const qty = async (variantId: string) =>
    ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId } });

  /** Creates a bare PENDING order (as an online-payment checkout would) to hang a reservation on. */
  async function pendingOrder(n = 1) {
    const addr = await ctx.prisma.address.create({
      data: { fullName: 'A', phone: '9876543210', houseNumber: '1', street: 'Street', city: 'C', state: 'Delhi', pincode: '110001' },
    });
    return ctx.prisma.order.create({
      data: {
        orderNumber: `AA-TEST-${Date.now()}${n}${Math.floor(Math.random() * 1000)}`,
        email: 'p@example.com',
        phone: '9876543210',
        status: 'PENDING',
        subtotal: 200000,
        grandTotal: 200000,
        shippingAddressId: addr.id,
        reservationExpiresAt: new Date(Date.now() + 60_000),
        payments: { create: { provider: 'test', status: 'PENDING', amount: 200000 } },
        items: { create: { variantId: fx.variants.S, productName: 'x', sku: 'TD-BLU-S', unitPrice: 200000, quantity: 1, lineTotal: 200000 } },
      },
    });
  }

  describe('concurrent purchases', () => {
    it('sells the last unit to exactly one of several simultaneous buyers', async () => {
      const bags = await Promise.all(Array.from({ length: 6 }, () => addToBag(ctx, fx.variants.M, 1)));
      expect(bags.every((b) => b.status < 300)).toBe(true);
      const results = await Promise.all(bags.map((b) => placeOrder(ctx, { cartToken: b.cartToken })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(5);
      expect((await qty(fx.variants.M)).quantity).toBe(0);
      expect(await ctx.prisma.order.count()).toBe(1);
      const sales = await ctx.prisma.inventoryTransaction.findMany({ where: { variantId: fx.variants.M, type: 'SALE' } });
      expect(sales).toHaveLength(1);
    });

    it('never oversells: 8 buyers for 5 units -> exactly 5 orders, stock 0', async () => {
      const bags = await Promise.all(Array.from({ length: 8 }, () => addToBag(ctx, fx.variants.S, 1)));
      const results = await Promise.all(bags.map((b) => placeOrder(ctx, { cartToken: b.cartToken })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(5);
      expect((await qty(fx.variants.S)).quantity).toBe(0);
      expect(await ctx.prisma.order.count()).toBe(5);
    });

    it('rolls back everything when only one line of a multi-line order is short', async () => {
      const bag = await addToBag(ctx, fx.variants.S, 1);
      await addToBag(ctx, fx.variants.M, 1, { cartToken: bag.cartToken });
      await ctx.prisma.inventory.update({ where: { variantId: fx.variants.M }, data: { quantity: 0 } });
      const res = await placeOrder(ctx, { cartToken: bag.cartToken });
      expect(res.status).toBe(409);
      // the in-stock line was not touched either
      expect((await qty(fx.variants.S)).quantity).toBe(5);
      expect(await ctx.prisma.inventoryTransaction.count()).toBe(0);
    });

    it('tracks each colour/size independently', async () => {
      await orderAsCustomer(ctx, 'a@example.com', fx.variants.S, 2);
      expect((await qty(fx.variants.S)).quantity).toBe(3);
      expect((await qty(fx.variants.M)).quantity).toBe(1);
    });

    it('the database itself refuses negative stock', async () => {
      await expect(
        ctx.prisma.inventory.update({ where: { variantId: fx.variants.M }, data: { quantity: -1 } }),
      ).rejects.toThrow();
    });
  });

  describe('reservations', () => {
    it('holds stock so it cannot be sold, then commits it on confirmation', async () => {
      const o = await pendingOrder();
      await ctx.prisma.$transaction((tx) =>
        inv.reserve(tx, o.id, [{ variantId: fx.variants.S, quantity: 4 }], new Date(Date.now() + 60_000), { type: 'SYSTEM' }),
      );
      expect(await qty(fx.variants.S)).toMatchObject({ quantity: 5, reservedQuantity: 4 });

      // only 1 left to sell now
      const bag = await addToBag(ctx, fx.variants.S, 2);
      expect(bag.status).toBeGreaterThanOrEqual(400);

      await ctx.prisma.$transaction((tx) => inv.commitHeld(tx, o.id, { type: 'SYSTEM' }));
      expect(await qty(fx.variants.S)).toMatchObject({ quantity: 1, reservedQuantity: 0 });
      expect((await ctx.prisma.inventoryReservation.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe('COMMITTED');
    });

    it('refuses to reserve more than is available, and rolls back', async () => {
      const o = await pendingOrder();
      await expect(
        ctx.prisma.$transaction(async (tx) => {
          await inv.reserve(tx, o.id, [{ variantId: fx.variants.S, quantity: 3 }], new Date(Date.now() + 60_000), { type: 'SYSTEM' });
          await inv.reserve(tx, o.id, [{ variantId: fx.variants.M, quantity: 2 }], new Date(Date.now() + 60_000), { type: 'SYSTEM' });
        }),
      ).rejects.toMatchObject({ response: { code: 'STOCK_CHANGED' } });
      expect(await qty(fx.variants.S)).toMatchObject({ reservedQuantity: 0 });
    });

    it('releases an expired reservation, cancels the order and frees the stock', async () => {
      const o = await pendingOrder();
      await ctx.prisma.$transaction((tx) =>
        inv.reserve(tx, o.id, [{ variantId: fx.variants.S, quantity: 3 }], new Date(Date.now() - 1000), { type: 'SYSTEM' }),
      );
      await ctx.prisma.order.update({ where: { id: o.id }, data: { reservationExpiresAt: new Date(Date.now() - 1000) } });

      const result = await ctx.app.get(MaintenanceService, { strict: false }).runOnce();
      expect(result.releasedOrders).toBe(1);

      const after = await ctx.prisma.order.findUniqueOrThrow({ where: { id: o.id } });
      expect(after).toMatchObject({ status: 'CANCELLED', cancelReason: 'Checkout expired' });
      expect(await qty(fx.variants.S)).toMatchObject({ quantity: 5, reservedQuantity: 0 });
      expect((await ctx.prisma.inventoryReservation.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe('RELEASED');
      expect((await ctx.prisma.payment.findFirstOrThrow({ where: { orderId: o.id } })).status).toBe('FAILED');
      const types = (await ctx.prisma.inventoryTransaction.findMany({ where: { orderId: o.id }, orderBy: { createdAt: 'asc' } })).map((t) => t.type);
      expect(types).toEqual(['RESERVE', 'RELEASE']);
      // running the sweep again changes nothing
      expect((await ctx.app.get(MaintenanceService, { strict: false }).runOnce()).releasedOrders).toBe(0);
    });

    it('leaves a still-valid reservation alone', async () => {
      const o = await pendingOrder();
      await ctx.prisma.$transaction((tx) =>
        inv.reserve(tx, o.id, [{ variantId: fx.variants.S, quantity: 1 }], new Date(Date.now() + 60_000), { type: 'SYSTEM' }),
      );
      expect((await ctx.app.get(MaintenanceService, { strict: false }).runOnce()).releasedOrders).toBe(0);
      expect(await qty(fx.variants.S)).toMatchObject({ reservedQuantity: 1 });
    });
  });

  describe('restoration', () => {
    it('restore() is idempotent: a second call puts nothing back', async () => {
      const o = await orderAsCustomer(ctx, 'a@example.com', fx.variants.S, 2);
      const first = await ctx.prisma.$transaction((tx) => inv.restore(tx, o.order.id, 'CANCEL_RESTOCK', { type: 'ADMIN' }));
      const second = await ctx.prisma.$transaction((tx) => inv.restore(tx, o.order.id, 'CANCEL_RESTOCK', { type: 'ADMIN' }));
      expect(first).toBe(2);
      expect(second).toBe(0);
      expect((await qty(fx.variants.S)).quantity).toBe(5);
    });
  });
});
