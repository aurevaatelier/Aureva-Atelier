import { auth, createAdmin, createCtx, orderAsCustomer, resetDb, seedCatalog } from './helpers';
import type { Fixture, TestCtx } from './helpers';

/** The catalogue is SKU-free: variants are identified by id; stock is per colour x size. */
describe('variants without SKU management', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
    manager = await createAdmin(ctx, 'nosku-manager@example.com', 'MANAGER');
  });

  const route = () => `/api/v1/admin/products/${fx.productId}/variants/bulk`;
  const blue = { name: 'Dark Blue', hex: '#1F3A5F' };
  const pink = { name: 'Pink', hex: '#E8A0B4' };
  const row = (c: { name: string; hex: string }, size: string, quantity: number) => ({
    color: c.name, hex: c.hex, size, quantity, isActive: true, pricePaise: 299900,
  });

  it('creates an independent colour x size matrix without any SKU input', async () => {
    const res = await ctx.http().post(route()).set(auth(manager)).send({
      colours: [blue, pink],
      sizes: ['S', 'M'],
      variants: [row(blue, 'S', 10), row(blue, 'M', 15), row(pink, 'S', 20)],
    }).expect(201);
    expect(JSON.stringify(res.body)).not.toMatch(/"sku"/i);

    const variants = await ctx.prisma.productVariant.findMany({
      where: { productId: fx.productId, color: { in: ['Dark Blue', 'Pink'] } },
      include: { inventory: true },
    });
    expect(variants).toHaveLength(3);
    expect(variants.every((v) => v.sku === null)).toBe(true);
    const stock = Object.fromEntries(variants.map((v) => [`${v.color}-${v.size}`, v.inventory?.quantity]));
    expect(stock).toEqual({ 'Dark Blue-S': 10, 'Dark Blue-M': 15, 'Pink-S': 20 });
  });

  it('adds a colour and a size without SKU, and sells it end to end', async () => {
    await ctx.http().post(`/api/v1/admin/products/${fx.productId}/colours`).set(auth(manager))
      .send({ name: 'Maroon', hex: '#800000', sizes: [{ size: 'S' }] }).expect(201);
    const maroon = await ctx.prisma.productVariant.findFirstOrThrow({ where: { productId: fx.productId, color: 'Maroon', size: 'S' } });
    expect(maroon.sku).toBeNull();
    await ctx.http().post(`/api/v1/admin/products/${fx.productId}/colours/maroon/sizes`).set(auth(manager))
      .send({ size: 'M' }).expect(201);
    await ctx.http().put(`/api/v1/admin/variants/${maroon.id}/inventory`).set(auth(manager)).send({ quantity: 3 }).expect(200);

    // A SKU-less variant is buyable; stock is reserved, then restored on cancel by existing flows.
    const { order } = await orderAsCustomer(ctx, 'nosku-buyer@example.com', maroon.id, 2);
    const item = await ctx.prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    expect(item.sku).toBe(`AA-${maroon.id}`);
    expect(JSON.stringify(order)).not.toMatch(/"sku"/i);
    const inv = await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: maroon.id } });
    expect(inv.reservedQuantity + (3 - inv.quantity)).toBe(2); // 2 units reserved or committed; no other stock moved
  });

  it('never exposes SKUs on public or admin lists', async () => {
    const pub = await ctx.http().get(`/api/v1/products/test-dress`).expect(200);
    expect(JSON.stringify(pub.body)).not.toMatch(/"sku"/i);
    const list = await ctx.http().get('/api/v1/admin/products').set(auth(manager)).expect(200);
    expect(JSON.stringify(list.body)).not.toMatch(/"sku"|productCode/i);
  });
});
