import {
  ADDRESS,
  addToBag,
  auth,
  createAdmin,
  createCtx,
  newKey,
  placeOrder,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

describe('Delivery rules (Cash on Delivery switch and PIN codes)', () => {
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
    admin = await createAdmin(ctx, 'boss@example.com', 'SUPER_ADMIN');
  });

  const save = (body: object, token = admin) =>
    ctx.http().put('/api/v1/admin/delivery-settings').set(auth(token)).send(body);
  const rules = (over: object = {}) => ({
    codEnabled: true,
    allowedPinPrefixes: [] as string[],
    blockedPinPrefixes: [] as string[],
    ...over,
  });
  const check = (pincode: string) => ctx.http().get(`/api/v1/delivery/check?pincode=${pincode}`);

  it('defaults to Cash on Delivery on and every PIN code served', async () => {
    const res = await ctx.http().get('/api/v1/admin/delivery-settings').set(auth(admin));
    expect(res.body).toEqual(rules());
    expect((await check(ADDRESS.pincode)).body.deliverable).toBe(true);
  });

  it('refuses a blocked PIN code in the checker, the quote and the order', async () => {
    expect((await save(rules({ blockedPinPrefixes: ['226'] }))).status).toBe(200);
    expect((await check(ADDRESS.pincode)).body).toMatchObject({ deliverable: false, methods: [] });

    const bag = await addToBag(ctx, fx.variants.S, 1);
    const quote = await ctx
      .http()
      .post('/api/v1/checkout/quote')
      .set('X-Cart-Token', bag.cartToken!)
      .send({ address: ADDRESS });
    expect(quote.body.serviceable).toBe(false);

    const order = await placeOrder(ctx, { cartToken: bag.cartToken });
    expect(order.status).toBe(409);
    expect(order.body.code).toBe('PIN_NOT_SERVICEABLE');
    expect(await ctx.prisma.order.count()).toBe(0);
    const stock = await ctx.prisma.inventory.findUniqueOrThrow({ where: { variantId: fx.variants.S } });
    expect(stock.quantity).toBe(5);
  });

  it('serves only the allowed PIN codes when a list is set, and blocked still wins', async () => {
    await save(rules({ allowedPinPrefixes: ['11', '226001'], blockedPinPrefixes: ['110099'] }));
    expect((await check('226001')).body.deliverable).toBe(true);
    expect((await check('110001')).body.deliverable).toBe(true);
    expect((await check('110099')).body.deliverable).toBe(false);
    expect((await check('560001')).body.deliverable).toBe(false);
  });

  it('pauses ordering when Cash on Delivery is switched off, without losing an earlier order', async () => {
    const first = await addToBag(ctx, fx.variants.S, 1);
    const key = newKey();
    const placed = await placeOrder(ctx, { cartToken: first.cartToken }, { idempotencyKey: key });
    expect(placed.status).toBe(201);

    await save(rules({ codEnabled: false }));
    const config = await ctx.http().get('/api/v1/checkout/config');
    expect(config.body.paymentMethods).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'COD', enabled: false })]),
    );

    // A repeated submit of the order already placed still returns it.
    const again = await placeOrder(ctx, { cartToken: first.cartToken }, { idempotencyKey: key });
    expect(again.body.orderNumber).toBe(placed.body.orderNumber);

    const second = await addToBag(ctx, fx.variants.S, 1);
    const refused = await placeOrder(ctx, { cartToken: second.cartToken });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('COD_UNAVAILABLE');
    expect(await ctx.prisma.order.count()).toBe(1);
  });

  it('lets only permitted admins change the rules, validates input and audits the change', async () => {
    const support = await createAdmin(ctx, 'help@example.com', 'SUPPORT');
    expect((await save(rules({ codEnabled: false }), support)).status).toBe(403);
    expect((await ctx.http().put('/api/v1/admin/delivery-settings').send(rules())).status).toBe(401);
    expect((await save(rules({ blockedPinPrefixes: ['0abc'] }))).status).toBe(400);
    expect(await ctx.prisma.deliverySettings.count()).toBe(0);

    await save(rules({ codEnabled: false }));
    const log = await ctx.prisma.auditLog.findFirst({ where: { action: 'delivery.update' } });
    expect(log).not.toBeNull();
  });
});
