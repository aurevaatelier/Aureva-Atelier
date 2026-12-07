import { VersioningType } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { AdminRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EMAIL_SENDER } from '../src/notifications/notification.service';
import type { EmailSender } from '../src/notifications/notification.service';

export class FakeSender implements EmailSender {
  enabled = true;
  sent: { to: string; subject: string; html: string; text: string; ref: string; sender?: string }[] = [];
  failNext = 0;
  async send(msg: FakeSender['sent'][number]) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('provider down');
    }
    this.sent.push(msg);
  }
}

export interface TestCtx {
  app: INestApplication;
  prisma: PrismaClient;
  mail: FakeSender;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

export async function createCtx(overrides: [token: unknown, value: unknown][] = []): Promise<TestCtx> {
  const mail = new FakeSender();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EMAIL_SENDER)
    .useValue(mail);
  for (const [token, value] of overrides) builder = builder.overrideProvider(token).useValue(value);
  const mod = await builder.compile();
  const app = mod.createNestApplication();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  await app.init();
  const prisma = new PrismaClient();
  return {
    app,
    prisma,
    mail,
    http: () => request(app.getHttpServer()),
    close: async () => {
      await app.close();
      await prisma.$disconnect();
    },
  };
}

/** Empties every table (not the migration history) so each test starts clean. */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = rows.map((r) => `"${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

export interface Fixture {
  productId: string;
  variants: { S: string; M: string };
}

/**
 * One purchasable product: price Rs 2,000, size S has `stockS` units and M has `stockM`.
 * Shipping is Rs 50 below Rs 3,000 and free from Rs 3,000.
 */
export async function seedCatalog(
  prisma: PrismaClient,
  stock: { S: number; M: number } = { S: 5, M: 1 },
): Promise<Fixture> {
  await prisma.shippingMethod.create({
    data: { code: 'STANDARD', name: 'Standard delivery', fee: 5000, freeAboveAmount: 300000 },
  });
  const cat = await prisma.category.create({ data: { name: 'Dresses', slug: 'dresses' } });
  const product = await prisma.product.create({
    data: {
      name: 'Test Dress',
      slug: 'test-dress',
      status: 'ACTIVE',
      basePrice: 200000,
      categoryId: cat.id,
    },
  });
  const mk = async (size: 'S' | 'M', qty: number) => {
    const v = await prisma.productVariant.create({
      data: { productId: product.id, size, color: 'Blue', title: 'Test Dress in Blue' },
    });
    await prisma.inventory.create({ data: { variantId: v.id, quantity: qty } });
    return v.id;
  };
  return { productId: product.id, variants: { S: await mk('S', stock.S), M: await mk('M', stock.M) } };
}

export const ADDRESS = {
  fullName: 'Asha Verma',
  phone: '9876543210',
  email: 'asha@example.com',
  houseNumber: '12B',
  street: 'MG Road',
  landmark: 'Near the park',
  city: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  country: 'IN',
};

let keySeq = 0;
export const newKey = () => `test-key-${Date.now()}-${++keySeq}-xxxxxxxxxx`;

/** Mints an access token exactly like AuthService.issueTokens does (real login is rate-limited). */
export async function mintToken(ctx: TestCtx, sub: string, email: string, type: 'user' | 'admin') {
  // Admin tokens carry a completed two-factor login, exactly like AdminAuthService issues them.
  const claims = type === 'admin' ? { mfa: true, authAt: Math.floor(Date.now() / 1000) } : {};
  return ctx.app.get(JwtService, { strict: false }).signAsync(
    { sub, email, type, ...claims },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '15m' },
  );
}

export async function registerCustomer(ctx: TestCtx, email: string) {
  const user = await ctx.prisma.user.create({
    data: { email, name: 'Test Customer', passwordHash: await bcrypt.hash('Passw0rd!x', 4) },
  });
  return { token: await mintToken(ctx, user.id, email, 'user'), userId: user.id };
}

export async function createAdmin(
  ctx: TestCtx,
  email: string,
  role: AdminRole = 'MANAGER',
) {
  const a = await ctx.prisma.adminUser.create({
    data: { email, name: `Admin ${role}`, role, passwordHash: await bcrypt.hash('AdminPass1!', 4), totpEnabledAt: new Date() },
  });
  return mintToken(ctx, a.id, email, 'admin');
}

/** Puts `qty` of a variant in a bag. Returns the bag's guest token (or undefined when signed in). */
export async function addToBag(
  ctx: TestCtx,
  variantId: string,
  qty: number,
  who: { token?: string; cartToken?: string } = {},
) {
  const req = ctx.http().post('/api/v1/cart/items');
  if (who.token) req.set('Authorization', `Bearer ${who.token}`);
  if (who.cartToken) req.set('X-Cart-Token', who.cartToken);
  const res = await req.send({ variantId, quantity: qty });
  return { status: res.status, body: res.body, cartToken: (res.body?.cartToken ?? who.cartToken) as string | undefined };
}

export function placeOrder(
  ctx: TestCtx,
  who: { token?: string; cartToken?: string },
  over: Record<string, unknown> = {},
) {
  const req = ctx.http().post('/api/v1/checkout/orders');
  if (who.token) req.set('Authorization', `Bearer ${who.token}`);
  if (who.cartToken) req.set('X-Cart-Token', who.cartToken);
  return req.send({
    contact: { email: ADDRESS.email, phone: ADDRESS.phone },
    address: ADDRESS,
    shippingMethod: 'STANDARD',
    paymentMethod: 'COD',
    idempotencyKey: newKey(),
    ...over,
  });
}

/** Signs up, bags `qty` of `variantId` and places a COD order. */
export async function orderAsCustomer(ctx: TestCtx, email: string, variantId: string, qty = 1) {
  const c = await registerCustomer(ctx, email);
  await addToBag(ctx, variantId, qty, { token: c.token });
  const res = await placeOrder(ctx, { token: c.token });
  if (res.status !== 201) throw new Error(`order failed: ${res.status} ${JSON.stringify(res.body)}`);
  const order = await ctx.prisma.order.findUniqueOrThrow({ where: { orderNumber: res.body.orderNumber } });
  return { ...c, order, orderNumber: res.body.orderNumber as string };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
