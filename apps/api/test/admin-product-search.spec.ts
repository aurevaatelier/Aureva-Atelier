/**
 * Admin product search and filters (GET /admin/products). Read-only: the tests check that a
 * search never changes a record.
 */
import type { AdminLookups, AdminProductList } from '@aureva/shared';
import { auth, createAdmin, createCtx, registerCustomer, resetDb, seedCatalog } from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Admin product search', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let manager: string;
  let support: string;
  let kurtaId: string;
  let draftId: string;
  let festive: string;
  let kurtas: string;

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma, { S: 5, M: 0 }); // Test Dress (Dresses), Blue S/M, published
    manager = await createAdmin(ctx, 'manager@example.com', 'MANAGER');
    support = await createAdmin(ctx, 'support@example.com', 'SUPPORT');
    kurtas = (await ctx.prisma.category.create({ data: { name: 'Kurtis', slug: 'kurtis' } })).id;
    festive = (
      await ctx.prisma.collection.create({ data: { name: 'Festive Edit', slug: 'festive-edit' } })
    ).id;
    // Published kurta in the Festive Edit: Ivory L (fully reserved, so out of stock)
    const kurta = await ctx.prisma.product.create({
      data: {
        name: 'Garden Kurta',
        slug: 'garden-kurta',
        productCode: 'GARDEN',
        status: 'ACTIVE',
        categoryId: kurtas,
        collections: { connect: { id: festive } },
        variants: {
          create: {
            sku: 'AUR-GARDEN-IV-L',
            color: 'Ivory',
            size: 'L',
            inventory: { create: { quantity: 2, reservedQuantity: 2 } },
          },
        },
      },
    });
    kurtaId = kurta.id;
    // Draft with no stock set at all
    draftId = (
      await ctx.prisma.product.create({
        data: {
          name: 'Noor Anarkali',
          slug: 'noor-anarkali',
          status: 'DRAFT',
          categoryId: kurtas,
          variants: { create: { sku: 'AUR-NOOR-PK-XL', color: 'Pink', size: 'XL' } },
        },
      })
    ).id;
  });

  const list = async (qs = '', token = manager) =>
    (await ctx.http().get(`/api/v1/admin/products${qs}`).set(auth(token)).expect(200))
      .body as AdminProductList;
  const ids = async (qs: string) => (await list(qs)).items.map((p) => p.id).sort();

  it('lists everything with display fields, tab counts and pagination info', async () => {
    const res = await list();
    expect(res).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    expect(res.counts).toEqual({ all: 3, published: 2, drafts: 1, outOfStock: 2 });
    const kurta = res.items.find((p) => p.id === kurtaId)!;
    expect(kurta).toMatchObject({
      name: 'Garden Kurta',
      productCode: 'GARDEN',
      status: 'ACTIVE',
      category: { id: kurtas, name: 'Kurtis' },
      collections: [{ id: festive, name: 'Festive Edit' }],
      stock: { status: 'out', available: 0 },
    });
    expect(kurta.variants).toEqual([
      expect.objectContaining({ sku: 'AUR-GARDEN-IV-L', color: 'Ivory', size: 'L' }),
    ]);
    // Test Dress: S has 5 available (above the threshold of 3), M has 0
    expect(res.items.find((p) => p.id === fx.productId)!.stock).toEqual({
      status: 'in',
      available: 5,
    });
  });

  it('searches name, partial SKU, colour, size, category, collection - case-insensitively', async () => {
    expect(await ids('?q=garden')).toEqual([kurtaId]);
    expect(await ids('?q=GARD')).toEqual([kurtaId]); // partial name, any case
    expect(await ids('?q=noor-pk')).toEqual([draftId]); // partial SKU
    expect(await ids('?q=td-blu')).toEqual([fx.productId]);
    expect(await ids('?q=ivory')).toEqual([kurtaId]); // colour
    expect(await ids('?q=xl')).toEqual([draftId]); // size
    expect(await ids('?q=kurtis')).toEqual([draftId, kurtaId].sort()); // category
    expect(await ids('?q=festive')).toEqual([kurtaId]); // collection
    expect(await ids('?q=garden%20ivory')).toEqual([kurtaId]); // every word must match
    expect(await ids('?q=garden%20pink')).toEqual([]);
    expect(await ids('?q=%20%20')).toHaveLength(3); // blank = everything
  });

  it('filters by tab and advanced filters, combined with search', async () => {
    expect(await ids('?status=ACTIVE')).toEqual([fx.productId, kurtaId].sort());
    expect(await ids('?status=DRAFT')).toEqual([draftId]);
    expect(await ids('?stock=out')).toEqual([draftId, kurtaId].sort());
    expect(await ids('?stock=in')).toEqual([fx.productId]);
    expect(await ids(`?categoryId=${kurtas}`)).toEqual([draftId, kurtaId].sort());
    expect(await ids(`?collectionId=${festive}`)).toEqual([kurtaId]);
    expect(await ids('?color=blue')).toEqual([fx.productId]);
    expect(await ids('?size=L')).toEqual([kurtaId]);
    // colour and size must be on the SAME variant
    expect(await ids('?color=Blue&size=L')).toEqual([]);
    // combined: search + category + status + stock
    const combined = await list(`?q=a&categoryId=${kurtas}&status=ACTIVE&stock=out`);
    expect(combined.items.map((p) => p.id)).toEqual([kurtaId]);
    // tab counts follow search and advanced filters, not the tab itself
    expect(combined.counts).toEqual({ all: 2, published: 1, drafts: 1, outOfStock: 2 });
  });

  it('returns an empty page, not an error, when nothing matches', async () => {
    const res = await list('?q=zzzz-nothing');
    expect(res).toMatchObject({ items: [], total: 0 });
    expect(res.counts).toEqual({ all: 0, published: 0, drafts: 0, outOfStock: 0 });
  });

  it('paginates a large catalogue on the server', async () => {
    const cat = (await ctx.prisma.category.findFirstOrThrow({ where: { slug: 'dresses' } })).id;
    await ctx.prisma.product.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({
        name: `Bulk Piece ${String(i).padStart(3, '0')}`,
        slug: `bulk-piece-${i}`,
        status: i % 2 ? 'ACTIVE' : 'DRAFT',
        categoryId: cat,
      })),
    });
    const started = Date.now();
    const p1 = await list('?q=bulk&pageSize=25');
    const elapsed = Date.now() - started;
    expect(p1).toMatchObject({ total: 250, page: 1, pageSize: 25 });
    expect(p1.items).toHaveLength(25);
    expect(p1.counts).toMatchObject({ all: 250, published: 125, drafts: 125 });
    const last = await list('?q=bulk&pageSize=25&page=10');
    expect(last.items).toHaveLength(25);
    expect(last.items[24]!.name).toBe('Bulk Piece 249');
    expect((await list('?q=bulk&pageSize=25&page=11')).items).toEqual([]);
    expect(elapsed).toBeLessThan(2000);
  });

  it('validates the query', async () => {
    for (const qs of [
      '?pageSize=500',
      '?page=0',
      '?status=DELETED',
      '?stock=maybe',
      `?q=${'x'.repeat(101)}`,
    ])
      await ctx.http().get(`/api/v1/admin/products${qs}`).set(auth(manager)).expect(400);
  });

  it('keeps existing permissions: any admin reads; customers and guests cannot', async () => {
    expect((await list('', support)).total).toBe(3);
    const customer = await registerCustomer(ctx, 'c@example.com');
    await ctx.http().get('/api/v1/admin/products').set(auth(customer.token)).expect(403);
    await ctx.http().get('/api/v1/admin/products').expect(401);
  });

  it('offers the colours and sizes in use for the filters', async () => {
    const l = (await ctx.http().get('/api/v1/admin/lookups').set(auth(manager)).expect(200))
      .body as AdminLookups;
    expect(l.variantOptions).toEqual({
      colors: ['Blue', 'Ivory', 'Pink'],
      sizes: ['S', 'M', 'L', 'XL'],
    });
  });

  it('never changes a record', async () => {
    const snapshot = async () => ({
      products: await ctx.prisma.product.findMany({ orderBy: { id: 'asc' } }),
      variants: await ctx.prisma.productVariant.findMany({ orderBy: { id: 'asc' } }),
      inventory: await ctx.prisma.inventory.findMany({ orderBy: { id: 'asc' } }),
    });
    const before = await snapshot();
    await list('?q=garden&stock=out&status=ACTIVE');
    await list(`?categoryId=${kurtas}&color=Pink&size=XL`);
    expect(await snapshot()).toEqual(before);
  });
});
