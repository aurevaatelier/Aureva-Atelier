import {
  ADDRESS,
  addToBag,
  auth,
  createAdmin,
  createCtx,
  placeOrder,
  registerCustomer,
  resetDb,
  seedCatalog,
} from './helpers';
import type { Fixture, TestCtx } from './helpers';

/** What the account form posts: a delivery address with NO e-mail. */
const addr = (over: Record<string, unknown> = {}) => ({
  fullName: 'Asha Verma',
  phone: '9876543210',
  houseNumber: '12B',
  street: 'MG Road',
  landmark: 'Near the park',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  country: 'IN',
  addressType: 'HOME',
  ...over,
});

describe('Saved addresses', () => {
  let ctx: TestCtx;
  let fx: Fixture;
  let a: { token: string; userId: string };
  let b: { token: string; userId: string };

  beforeAll(async () => {
    ctx = await createCtx();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    fx = await seedCatalog(ctx.prisma);
    a = await registerCustomer(ctx, 'a@example.com');
    b = await registerCustomer(ctx, 'b@example.com');
  });

  const save = (
    token: string,
    body: Record<string, unknown> = addr(),
    path = '/api/v1/addresses',
  ) => ctx.http().post(path).set(auth(token)).send(body);
  const list = async (token: string) =>
    (await ctx.http().get('/api/v1/addresses').set(auth(token)).expect(200)).body.items as {
      id: string;
      isDefault: boolean;
      addressType: string;
      fullName: string;
      pincode: string;
      landmark: string | null;
    }[];
  const defaults = (items: { isDefault: boolean }[]) => items.filter((i) => i.isDefault).length;

  describe('saving', () => {
    it('saves an address WITHOUT an e-mail (the original "cannot save" bug) and returns it', async () => {
      const res = await save(a.token);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        fullName: 'Asha Verma',
        pincode: '226001',
        landmark: 'Near the park',
        addressType: 'HOME',
        isDefault: true, // the first address is always the default
        email: null,
      });
    });

    it('persists: a fresh request lists it, stored against this customer', async () => {
      await save(a.token).expect(201);
      const items = await list(a.token);
      expect(items).toHaveLength(1);
      const row = await ctx.prisma.address.findUniqueOrThrow({ where: { id: items[0]!.id } });
      expect(row.userId).toBe(a.userId);
    });

    it('stores home / work / other types and defaults to home', async () => {
      await save(a.token, addr({ addressType: 'WORK' })).expect(201);
      await save(a.token, addr({ addressType: undefined, houseNumber: '5' })).expect(201);
      await save(a.token, addr({ addressType: 'OTHER', houseNumber: '6' })).expect(201);
      const types = (await list(a.token)).map((i) => i.addressType).sort();
      expect(types).toEqual(['HOME', 'OTHER', 'WORK']);
    });

    it('accepts an optional e-mail and treats an empty one as absent', async () => {
      expect((await save(a.token, addr({ email: '' }))).status).toBe(201);
      const withMail = await save(a.token, addr({ email: 'Asha@Example.com', houseNumber: '7' }));
      expect(withMail.body.email).toBe('asha@example.com');
      expect((await save(a.token, addr({ email: 'not-an-email', houseNumber: '8' }))).status).toBe(
        400,
      );
    });

    it('still works on the legacy /account/addresses path', async () => {
      await save(a.token, addr(), '/api/v1/account/addresses').expect(201);
      const res = await ctx.http().get('/api/v1/account/addresses').set(auth(a.token));
      expect(res.body.items).toHaveLength(1);
    });

    it.each([
      ['PIN code starting with 0', { pincode: '012345' }],
      ['PIN code too short', { pincode: '2260' }],
      ['PIN code with letters', { pincode: '22600A' }],
      ['mobile number not starting 6-9', { phone: '1234567890' }],
      ['mobile number too short', { phone: '98765' }],
      ['missing name', { fullName: '' }],
      ['missing house number', { houseNumber: '' }],
      ['missing street', { street: '' }],
      ['missing city', { city: '' }],
      ['unknown state', { state: 'Atlantis' }],
      ['unknown address type', { addressType: 'CASTLE' }],
      ['non-Indian country', { country: 'US' }],
    ])('rejects %s (400) and stores nothing', async (_l, patch) => {
      const res = await save(a.token, addr(patch));
      expect(res.status).toBe(400);
      expect(await ctx.prisma.address.count({ where: { userId: a.userId } })).toBe(0);
    });

    it('requires a signed-in customer (401 anonymous, 403 admin)', async () => {
      await ctx.http().post('/api/v1/addresses').send(addr()).expect(401);
      await ctx.http().get('/api/v1/addresses').expect(401);
      const admin = await createAdmin(ctx, 'admin@example.com');
      await ctx.http().post('/api/v1/addresses').set(auth(admin)).send(addr()).expect(403);
    });

    it('ignores any attempt to set the owner from the request body', async () => {
      const res = await save(a.token, addr({ userId: b.userId }));
      expect(res.status).toBe(201);
      expect(await list(b.token)).toHaveLength(0);
      expect(await list(a.token)).toHaveLength(1);
    });

    it('caps the address book at 15', async () => {
      for (let i = 0; i < 15; i++)
        await save(a.token, addr({ houseNumber: String(i + 1) })).expect(201);
      const over = await save(a.token, addr({ houseNumber: '99' }));
      expect(over.status).toBe(409);
      expect(over.body.code).toBe('ADDRESS_LIMIT');
    });
  });

  describe('multiple addresses and the default', () => {
    it('keeps several addresses, with exactly one default', async () => {
      await save(a.token, addr({ houseNumber: '1' })).expect(201);
      await save(a.token, addr({ houseNumber: '2' })).expect(201);
      await save(a.token, addr({ houseNumber: '3' })).expect(201);
      const items = await list(a.token);
      expect(items).toHaveLength(3);
      expect(defaults(items)).toBe(1);
      expect(items[0]!.isDefault).toBe(true); // default is listed first
    });

    it('lets a new address be saved as the default, demoting the previous one', async () => {
      const first = (await save(a.token, addr({ houseNumber: '1' }))).body;
      const second = (await save(a.token, addr({ houseNumber: '2', isDefault: true }))).body;
      expect(second.isDefault).toBe(true);
      const items = await list(a.token);
      expect(defaults(items)).toBe(1);
      expect(items.find((i) => i.id === first.id)!.isDefault).toBe(false);
    });

    it('sets another address as default via the endpoint', async () => {
      await save(a.token, addr({ houseNumber: '1' })).expect(201);
      const second = (await save(a.token, addr({ houseNumber: '2' }))).body;
      await ctx
        .http()
        .post(`/api/v1/addresses/${second.id}/default`)
        .set(auth(a.token))
        .expect(200);
      const items = await list(a.token);
      expect(defaults(items)).toBe(1);
      expect(items[0]!.id).toBe(second.id);
    });

    it('can make an address the default by editing it', async () => {
      await save(a.token, addr({ houseNumber: '1' })).expect(201);
      const second = (await save(a.token, addr({ houseNumber: '2' }))).body;
      const res = await ctx
        .http()
        .patch(`/api/v1/addresses/${second.id}`)
        .set(auth(a.token))
        .send(addr({ houseNumber: '2', isDefault: true }));
      expect(res.body.isDefault).toBe(true);
      expect(defaults(await list(a.token))).toBe(1);
    });

    it('never leaves a customer without a default: unticking it on the default is ignored', async () => {
      const first = (await save(a.token)).body;
      const res = await ctx
        .http()
        .patch(`/api/v1/addresses/${first.id}`)
        .set(auth(a.token))
        .send(addr({ isDefault: false }));
      expect(res.body.isDefault).toBe(true);
    });

    it('survives concurrent saves: still exactly one default (database-enforced)', async () => {
      await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          save(a.token, addr({ houseNumber: String(i + 1), isDefault: true })),
        ),
      );
      const items = await list(a.token);
      expect(items).toHaveLength(6);
      expect(defaults(items)).toBe(1);
    });

    it('the database itself refuses a second default for one customer', async () => {
      await save(a.token).expect(201);
      await expect(
        ctx.prisma.address.create({
          data: {
            ...addr(),
            userId: a.userId,
            isDefault: true,
            landmark: null,
            addressType: 'HOME',
          } as never,
        }),
      ).rejects.toThrow();
    });

    it("each customer's default is independent", async () => {
      await save(a.token).expect(201);
      const bFirst = (await save(b.token)).body;
      expect(bFirst.isDefault).toBe(true);
    });
  });

  describe('editing and deleting', () => {
    it('edits an address and persists the change', async () => {
      const created = (await save(a.token)).body;
      const res = await ctx
        .http()
        .patch(`/api/v1/addresses/${created.id}`)
        .set(auth(a.token))
        .send(addr({ street: 'Hazratganj', landmark: '', addressType: 'WORK' }));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ street: 'Hazratganj', landmark: null, addressType: 'WORK' });
      const items = await list(a.token);
      expect(items[0]).toMatchObject({ landmark: null, addressType: 'WORK' });
    });

    it('rejects an invalid edit (400) and leaves the address untouched', async () => {
      const created = (await save(a.token)).body;
      await ctx
        .http()
        .patch(`/api/v1/addresses/${created.id}`)
        .set(auth(a.token))
        .send(addr({ pincode: 'abc' }))
        .expect(400);
      expect((await list(a.token))[0]!.pincode).toBe('226001');
    });

    it('deletes an address; deleting the default promotes the newest remaining one', async () => {
      const first = (await save(a.token, addr({ houseNumber: '1' }))).body;
      const second = (await save(a.token, addr({ houseNumber: '2' }))).body;
      const third = (await save(a.token, addr({ houseNumber: '3' }))).body;
      await ctx.http().delete(`/api/v1/addresses/${first.id}`).set(auth(a.token)).expect(200);
      let items = await list(a.token);
      expect(items).toHaveLength(2);
      expect(items.find((i) => i.isDefault)!.id).toBe(third.id);
      await ctx.http().delete(`/api/v1/addresses/${third.id}`).set(auth(a.token)).expect(200);
      items = await list(a.token);
      expect(items.map((i) => i.id)).toEqual([second.id]);
      expect(items[0]!.isDefault).toBe(true);
      await ctx.http().delete(`/api/v1/addresses/${second.id}`).set(auth(a.token)).expect(200);
      expect(await list(a.token)).toEqual([]);
    });

    it('deleting twice is a 404, not a crash', async () => {
      const created = (await save(a.token)).body;
      await ctx.http().delete(`/api/v1/addresses/${created.id}`).set(auth(a.token)).expect(200);
      await ctx.http().delete(`/api/v1/addresses/${created.id}`).set(auth(a.token)).expect(404);
    });
  });

  describe('customer isolation', () => {
    it("customer B cannot see, edit, delete or default customer A's address (404, data intact)", async () => {
      const mine = (await save(a.token)).body;
      expect(await list(b.token)).toEqual([]);
      await ctx
        .http()
        .patch(`/api/v1/addresses/${mine.id}`)
        .set(auth(b.token))
        .send(addr({ street: 'Hijacked' }))
        .expect(404);
      await ctx.http().post(`/api/v1/addresses/${mine.id}/default`).set(auth(b.token)).expect(404);
      await ctx.http().delete(`/api/v1/addresses/${mine.id}`).set(auth(b.token)).expect(404);
      const row = await ctx.prisma.address.findUniqueOrThrow({ where: { id: mine.id } });
      expect(row).toMatchObject({ street: 'MG Road', userId: a.userId, isDefault: true });
    });

    it('a foreign id is indistinguishable from a missing one', async () => {
      const mine = (await save(a.token)).body;
      const foreign = await ctx.http().delete(`/api/v1/addresses/${mine.id}`).set(auth(b.token));
      const missing = await ctx
        .http()
        .delete('/api/v1/addresses/does-not-exist')
        .set(auth(b.token));
      expect(foreign.status).toBe(missing.status);
      expect(foreign.body.message).toBe(missing.body.message);
    });
  });

  describe('checkout integration', () => {
    const orderWith = (token: string, over: Record<string, unknown> = {}) => {
      const p = (async () => {
        await addToBag(ctx, fx.variants.S, 1, { token });
        return placeOrder(ctx, { token }, over);
      })();
      return Object.assign(p, {
        expect: async (code: number) => {
          const r = await p;
          expect(r.status).toBe(code);
          return r;
        },
      });
    };
    const orderRow = (orderNumber: string) =>
      ctx.prisma.order.findUniqueOrThrow({
        where: { orderNumber },
        include: { shippingAddress: true },
      });

    it('lists the default address first, so checkout can preselect it', async () => {
      await save(a.token, addr({ houseNumber: '1' })).expect(201);
      const second = (await save(a.token, addr({ houseNumber: '2', isDefault: true }))).body;
      const items = await list(a.token);
      expect(items[0]!.id).toBe(second.id);
      expect(items[0]!.isDefault).toBe(true);
    });

    it('orders to the default address', async () => {
      const def = (await save(a.token, addr({ houseNumber: 'DEFAULT-1' }))).body;
      const res = await orderWith(a.token, { addressId: def.id, address: undefined }).expect(201);
      expect((await orderRow(res.body.orderNumber)).shippingAddress).toMatchObject({
        houseNumber: 'DEFAULT-1',
        userId: null,
      });
    });

    it('lets the customer choose a different saved address', async () => {
      await save(a.token, addr({ houseNumber: 'DEFAULT-1' })).expect(201);
      const other = (
        await save(
          a.token,
          addr({ houseNumber: 'OTHER-2', city: 'Delhi', state: 'Delhi', pincode: '110001' }),
        )
      ).body;
      const res = await orderWith(a.token, { addressId: other.id, address: undefined }).expect(201);
      expect((await orderRow(res.body.orderNumber)).shippingAddress).toMatchObject({
        houseNumber: 'OTHER-2',
        pincode: '110001',
      });
    });

    it('adds a new address during checkout and saves it to the account', async () => {
      const res = await orderWith(a.token, {
        address: addr({ houseNumber: 'NEW-9' }),
        saveAddress: true,
      }).expect(201);
      expect((await orderRow(res.body.orderNumber)).shippingAddress.houseNumber).toBe('NEW-9');
      const items = await list(a.token);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ isDefault: true });
    });

    it('does not save the address when the customer did not ask to', async () => {
      await orderWith(a.token, { address: addr(), saveAddress: false }).expect(201);
      expect(await list(a.token)).toEqual([]);
    });

    it('accepts a checkout address without an e-mail (falls back to the contact e-mail)', async () => {
      const res = await orderWith(a.token, { address: addr() }).expect(201);
      const row = await orderRow(res.body.orderNumber);
      expect(row.email).toBe(ADDRESS.email);
      expect(row.shippingAddress.email).toBe(ADDRESS.email);
    });

    it('validates the address on the server: bad PIN / phone create no order', async () => {
      expect((await orderWith(a.token, { address: addr({ pincode: '000000' }) })).status).toBe(400);
      expect((await orderWith(a.token, { address: addr({ phone: '1111111111' }) })).status).toBe(
        400,
      );
      expect(await ctx.prisma.order.count()).toBe(0);
    });

    it("refuses another customer's saved address id (404) and creates no order", async () => {
      const bs = (await save(b.token)).body;
      const res = await orderWith(a.token, { addressId: bs.id, address: undefined });
      expect(res.status).toBe(404);
      expect(await ctx.prisma.order.count()).toBe(0);
    });

    it('an order keeps its address snapshot when the saved address is later edited or deleted', async () => {
      const saved = (await save(a.token, addr({ houseNumber: 'ORIGINAL-1' }))).body;
      const placed = await orderWith(a.token, { addressId: saved.id, address: undefined }).expect(
        201,
      );
      const before = await orderRow(placed.body.orderNumber);

      // edit, then delete the saved address
      await ctx
        .http()
        .patch(`/api/v1/addresses/${saved.id}`)
        .set(auth(a.token))
        .send(addr({ houseNumber: 'CHANGED-2', street: 'Elsewhere' }))
        .expect(200);
      await ctx.http().delete(`/api/v1/addresses/${saved.id}`).set(auth(a.token)).expect(200);
      expect(await list(a.token)).toEqual([]);

      // the order is untouched and still readable by its owner
      const after = await orderRow(placed.body.orderNumber);
      expect(after.shippingAddress).toMatchObject({ houseNumber: 'ORIGINAL-1', street: 'MG Road' });
      expect(after.shippingAddressId).toBe(before.shippingAddressId);
      const view = await ctx.http().get(`/api/v1/orders/${before.id}`).set(auth(a.token));
      expect(view.status).toBe(200);
      expect(view.body.address).toMatchObject({
        houseNumber: 'ORIGINAL-1',
        street: 'MG Road',
        landmark: 'Near the park',
      });
    });

    it('the order snapshot is never reachable as a saved address', async () => {
      await orderWith(a.token, {
        address: addr({ houseNumber: 'SNAP-1' }),
        saveAddress: false,
      }).expect(201);
      expect(await list(a.token)).toEqual([]);
    });
  });
});
