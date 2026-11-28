import { auth, createAdmin, createCtx, registerCustomer, resetDb, seedCatalog } from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('automatic SKU management', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;

  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
    manager = await createAdmin(ctx, 'sku-manager@example.com', 'MANAGER');
  });

  const route = () => `/api/v1/admin/products/${fx.productId}/variants/bulk`;
  const colour = { name: 'Powder Blue', code: 'PB', hex: '#A8C8DC' };
  const variant = (size: string, extra: Record<string, unknown> = {}, c = colour) => ({
    color: c.name, colorCode: c.code, hex: c.hex, size, skuMode: 'AUTO', quantity: 0, isActive: true, ...extra,
  });

  it('creates the full colour and size matrix with distinct SKUs and stock rows', async () => {
    const response = await ctx.http().post(route()).set(auth(manager)).send({
      productCode: 'NOOR', colours: [colour], sizes: ['S', 'M', 'L'],
      variants: ['S', 'M', 'L'].map((size) => variant(size, { quantity: 4, pricePaise: 299900 })),
    }).expect(201);
    const added = response.body.colours.find((c: { name: string }) => c.name === colour.name).variants;
    expect(added.map((v: { sku: string }) => v.sku)).toEqual(['AUR-NOOR-PB-S', 'AUR-NOOR-PB-M', 'AUR-NOOR-PB-L']);
    const search = await ctx.http().get('/api/v1/admin/products?q=AUR-NOOR-PB-M').set(auth(manager)).expect(200);
    expect(search.body.items.some((p: { id: string }) => p.id === fx.productId)).toBe(true);
    const rows = await ctx.prisma.productVariant.findMany({ where: { id: { in: added.map((v: { id: string }) => v.id) } }, include: { inventory: true } });
    expect(rows.every((v) => v.inventory?.quantity === 4 && v.priceOverride === 299900)).toBe(true);
    await ctx.http().patch(`/api/v1/admin/variants/${rows[0]!.id}`).set(auth(manager)).send({ priceOverride: 250000 }).expect(200);
    expect((await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: rows[0]!.id } })).quantity).toBe(4);
  });

  it('normalizes lowercase custom SKUs and rejects conflicts or invalid characters', async () => {
    const pink = { name: 'Pink', code: 'PK', hex: '#FFC0CB' };
    const create = (sku: string) => ctx.http().post(route()).set(auth(manager)).send({
      productCode: 'NOOR', colours: [pink], sizes: ['XL'], variants: [variant('XL', { skuMode: 'CUSTOM', sku }, pink)],
    });
    const created = await create('my-custom-1').expect(201);
    expect(created.body.colours.find((c: { name: string }) => c.name === 'Pink').variants[0].sku).toBe('MY-CUSTOM-1');
    const yellow = { name: 'Yellow', code: 'YL', hex: '#FFFF00' };
    await ctx.http().post(route()).set(auth(manager)).send({ productCode: 'NOOR', colours: [yellow], sizes: ['XL'], variants: [variant('XL', { skuMode: 'CUSTOM', sku: 'td-blu-s' }, yellow)] }).expect(409);
    const red = { name: 'Red', code: 'RD', hex: '#FF0000' };
    await ctx.http().post(route()).set(auth(manager)).send({ productCode: 'NOOR', colours: [red], sizes: ['XL'], variants: [variant('XL', { skuMode: 'CUSTOM', sku: 'not_allowed.dot' }, red)] }).expect(400);
  });

  it('rejects duplicate combinations and customer writes', async () => {
    await ctx.http().post(route()).set(auth(manager)).send({
      productCode: 'NOOR', colours: [colour], sizes: ['S'], variants: [variant('S'), variant('S')],
    }).expect(422);
    const customer = await registerCustomer(ctx, 'sku-customer@example.com');
    await ctx.http().post(route()).set(auth(customer.token)).send({
      productCode: 'NOOR', colours: [colour], sizes: ['S'], variants: [variant('S')],
    }).expect(403);
  });
});
