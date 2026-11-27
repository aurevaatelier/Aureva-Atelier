import type { TestCtx } from './helpers';

// The switch is read when the app's configuration loads, so set it before the app is imported
// (dynamic import below). Jest gives each spec file its own module registry and environment copy.
process.env.CHECKOUT_ENABLED = 'false';

describe('checkout kill-switch (CHECKOUT_ENABLED=false)', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    const { createCtx, resetDb } = await import('./helpers');
    ctx = await createCtx();
    await resetDb(ctx.prisma);
  });
  afterAll(async () => {
    await ctx.close();
    delete process.env.CHECKOUT_ENABLED;
  });

  it('advertises that checkout is closed', async () => {
    const res = await ctx.http().get('/api/v1/checkout/config');
    expect(res.status).toBe(200);
    expect(res.body.checkoutEnabled).toBe(false);
  });

  it('refuses to place any order, before touching the bag or stock', async () => {
    const res = await ctx
      .http()
      .post('/api/v1/checkout/orders')
      .send({
        contact: { email: 'asha@example.com', phone: '9876543210' },
        address: {
          fullName: 'Asha Verma',
          phone: '9876543210',
          houseNumber: '12B',
          street: 'MG Road',
          city: 'Lucknow',
          state: 'Uttar Pradesh',
          pincode: '226001',
        },
        shippingMethod: 'STANDARD',
        paymentMethod: 'COD',
        idempotencyKey: 'kill-switch-test-key-0001',
      });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('CHECKOUT_DISABLED');
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('browsing, the bag and accounts keep working', async () => {
    expect((await ctx.http().get('/api/v1/catalog')).status).toBe(200);
    expect((await ctx.http().get('/api/v1/cart')).status).toBe(200);
    const reg = await ctx
      .http()
      .post('/api/v1/auth/register')
      .send({ name: 'Asha Verma', email: 'asha.ks@example.com', password: 'Passw0rd!x' });
    expect(reg.status).toBe(201);
  });
});
