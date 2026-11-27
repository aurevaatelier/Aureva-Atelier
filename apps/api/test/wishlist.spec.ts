import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { auth, createCtx, registerCustomer, resetDb, seedCatalog } from './helpers';
import type { TestCtx } from './helpers';

describe('customer wishlist', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await createCtx();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('requires authentication and a customer identity', async () => {
    expect((await ctx.http().get('/api/v1/wishlist')).status).toBe(401);
    const admin = await ctx.prisma.adminUser.create({
      data: { email: 'w-admin@example.com', name: 'Admin', passwordHash: 'x' },
    });
    const { mintToken } = await import('./helpers');
    const token = await mintToken(ctx, admin.id, admin.email, 'admin');
    expect((await ctx.http().get('/api/v1/wishlist').set(auth(token))).status).toBe(403);
  });

  it('adds, retrieves, idempotently merges and removes a product with an optional variant', async () => {
    const { productId, variants } = await seedCatalog(ctx.prisma);
    const customer = await registerCustomer(ctx, 'wish@example.com');
    const add = await ctx
      .http()
      .post('/api/v1/wishlist/items')
      .set(auth(customer.token))
      .send({ productId, variantId: variants.S });
    expect(add.status).toBe(201);
    expect(add.body.items).toHaveLength(1);
    expect(add.body.items[0].variant.size).toBe('S');
    const duplicate = await ctx
      .http()
      .post('/api/v1/wishlist/items')
      .set(auth(customer.token))
      .send({ productId, variantId: variants.M });
    expect(duplicate.status).toBe(201);
    expect(await ctx.prisma.wishlist.count({ where: { userId: customer.userId } })).toBe(1);
    expect(duplicate.body.items[0].variant.size).toBe('M');
    const merged = await ctx
      .http()
      .post('/api/v1/wishlist/merge')
      .set(auth(customer.token))
      .send({ items: [{ productId }, { productId }] });
    expect(merged.status).toBe(201);
    expect(merged.body.items).toHaveLength(1);
    expect(
      (await ctx.http().get('/api/v1/wishlist').set(auth(customer.token))).body.items,
    ).toHaveLength(1);
    expect(
      (await ctx.http().delete(`/api/v1/wishlist/items/${productId}`).set(auth(customer.token)))
        .body.items,
    ).toHaveLength(0);
  });

  it('rejects invalid products and variants, keeps account ownership isolated, and ignores unavailable products on merge', async () => {
    const { productId, variants } = await seedCatalog(ctx.prisma);
    const a = await registerCustomer(ctx, 'wish-a@example.com');
    const b = await registerCustomer(ctx, 'wish-b@example.com');
    expect(
      (
        await ctx
          .http()
          .post('/api/v1/wishlist/items')
          .set(auth(a.token))
          .send({ productId: 'missing' })
      ).status,
    ).toBe(404);
    expect(
      (
        await ctx
          .http()
          .post('/api/v1/wishlist/items')
          .set(auth(a.token))
          .send({ productId, variantId: variants.S + 'bad' })
      ).status,
    ).toBe(400);
    await ctx.http().post('/api/v1/wishlist/items').set(auth(a.token)).send({ productId });
    expect((await ctx.http().get('/api/v1/wishlist').set(auth(b.token))).body.items).toHaveLength(
      0,
    );
    await ctx.http().delete(`/api/v1/wishlist/items/${productId}`).set(auth(b.token));
    expect(await ctx.prisma.wishlist.count({ where: { userId: a.userId, productId } })).toBe(1);
    expect(
      (
        await ctx
          .http()
          .post('/api/v1/wishlist/merge')
          .set(auth(b.token))
          .send({ items: [{ productId: 'deleted' }] })
      ).body.items,
    ).toHaveLength(0);
    await ctx.prisma.product.update({ where: { id: productId }, data: { status: 'ARCHIVED' } });
    expect((await ctx.http().get('/api/v1/wishlist').set(auth(a.token))).body.items).toHaveLength(
      0,
    );
    expect(
      (await ctx.http().get(`/api/v1/wishlist/guest-products?ids=${productId}`)).body.items,
    ).toHaveLength(0);
    await ctx.prisma.product.update({ where: { id: productId }, data: { status: 'ACTIVE' } });
    await ctx.http().post('/api/v1/wishlist/items').set(auth(a.token)).send({ productId });
    await ctx.prisma.product.delete({ where: { id: productId } });
    expect(await ctx.prisma.wishlist.count({ where: { userId: a.userId, productId } })).toBe(0);
  });

  it('handles concurrent duplicate additions through the unique key', async () => {
    const { productId } = await seedCatalog(ctx.prisma);
    const customer = await registerCustomer(ctx, 'wish-race@example.com');
    const send = () =>
      ctx.http().post('/api/v1/wishlist/items').set(auth(customer.token)).send({ productId });
    const responses = await Promise.all([send(), send(), send(), send()]);
    expect(responses.every((response) => response.status === 201)).toBe(true);
    expect(await ctx.prisma.wishlist.count({ where: { userId: customer.userId, productId } })).toBe(
      1,
    );
  });
});
