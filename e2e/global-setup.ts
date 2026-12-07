import { ADMIN, ADMIN_TOTP_SECRET, encryptTotpSecret } from './admin-helpers';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Resolve Prisma and bcrypt from the API workspace (they are not root dependencies).
const apiRequire = createRequire(join(__dirname, '..', 'apps', 'api', 'package.json'));
const { PrismaClient } = apiRequire('@prisma/client') as typeof import('@prisma/client');
const bcrypt = apiRequire('bcryptjs') as typeof import('bcryptjs');

export const CUSTOMER = {
  email: 'e2e.customer@example.com',
  password: 'Passw0rd!x',
  name: 'E2E Customer',
};
export { ADMIN } from './admin-helpers';

/** Wipes the e2e database and seeds one purchasable product, a customer and an admin. */
export default async function globalSetup(): Promise<void> {
  const url = process.env.E2E_DATABASE_URL!;
  if (!new URL(url).pathname.endsWith('_e2e')) {
    throw new Error('Refusing to reset a database whose name does not end in _e2e');
  }
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );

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
        description: 'A dress for end-to-end tests.',
      },
    });
    for (const [size, qty] of [
      ['S', 20],
      ['M', 20],
      ['XL', 0],
    ] as const) {
      const v = await prisma.productVariant.create({
        data: {
          productId: product.id,
          size,
          sizeNumber: size === 'S' ? 1 : 2,
          color: 'Blue',
          colorHex: '#7FA3D6',
          title: 'Test Dress in Blue',
        },
      });
      await prisma.inventory.create({ data: { variantId: v.id, quantity: qty } });
      if (size === 'S') {
        await prisma.productImage.create({
          data: {
            productId: product.id,
            variantId: v.id,
            url: '/products/noor-banner.jpg',
            altText: 'Test Dress',
            isPrimary: true,
          },
        });
      }
    }
    await prisma.user.create({
      data: {
        email: CUSTOMER.email,
        name: CUSTOMER.name,
        passwordHash: await bcrypt.hash(CUSTOMER.password, 4),
      },
    });
    await prisma.adminUser.create({
      data: {
        email: ADMIN.email,
        name: 'E2E Admin',
        role: 'SUPER_ADMIN',
        passwordHash: await bcrypt.hash(ADMIN.password, 4),
        totpSecretEnc: encryptTotpSecret(ADMIN_TOTP_SECRET),
        totpEnabledAt: new Date(),
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}
