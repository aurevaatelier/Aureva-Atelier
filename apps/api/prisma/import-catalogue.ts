/**
 * One-time copy of the catalogue into an EMPTY production database. See
 * docs/production-data-migration-plan.md.
 *
 * Only the tables listed here are read: no customers, administrators, carts, orders, reviews,
 * e-mails, logs, stock or coupons are copied. The source is never written to.
 *
 *   SOURCE_DATABASE_URL=... TARGET_DATABASE_URL=... npx ts-node prisma/import-catalogue.ts [--apply]
 *
 * Without --apply it only reports what would be copied.
 */
import { Prisma, PrismaClient } from '@prisma/client';

const url = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
};

const describe = (raw: string) => {
  const u = new URL(raw);
  return `${u.hostname}${u.pathname}`;
};

async function read(db: PrismaClient) {
  const config = await db.homepageConfiguration.findUnique({
    where: { id: 'default' },
    include: { publishedRevision: true },
  });
  return {
    categories: await db.category.findMany({ orderBy: { id: 'asc' } }),
    collections: await db.collection.findMany({
      orderBy: { id: 'asc' },
      include: { products: { select: { id: true }, orderBy: { id: 'asc' } } },
    }),
    products: await db.product.findMany({ orderBy: { id: 'asc' } }),
    variants: await db.productVariant.findMany({ orderBy: { id: 'asc' } }),
    images: await db.productImage.findMany({ orderBy: { id: 'asc' } }),
    shipping: await db.shippingMethod.findMany({ orderBy: { id: 'asc' } }),
    revision: config?.publishedRevision ?? null,
  };
}

type Data = Awaited<ReturnType<typeof read>>;

/** What the target must contain afterwards: ratings start at zero, no author references. */
function expected(data: Data): Data {
  return {
    ...data,
    products: data.products.map((p) => ({ ...p, ratingCount: 0, ratingSum: 0 })),
    revision: data.revision && { ...data.revision, publishedById: null, publishedByName: null },
  };
}

const counts = (d: Data) => ({
  categories: d.categories.length,
  collections: d.collections.length,
  collectionLinks: d.collections.reduce((n, c) => n + c.products.length, 0),
  products: d.products.length,
  variants: d.variants.length,
  images: d.images.length,
  shippingMethods: d.shipping.length,
  homepageRevision: d.revision ? 1 : 0,
});

/** The starter homepage that the migrations insert into every new database. */
const STARTER_REVISION = 'homepage-initial';

async function assertEmpty(db: PrismaClient) {
  const config = await db.homepageConfiguration.findUnique({ where: { id: 'default' } });
  const found = {
    categories: await db.category.count(),
    products: await db.product.count(),
    collections: await db.collection.count(),
    shippingMethods: await db.shippingMethod.count(),
    publishedHomepages: await db.homepageRevision.count({
      where: { id: { not: STARTER_REVISION } },
    }),
    homepageDraftEdits: (config?.draftVersion ?? 1) - 1,
    users: await db.user.count(),
    orders: await db.order.count(),
  };
  const used = Object.entries(found).filter(([, n]) => n > 0);
  if (used.length) {
    throw new Error(`Target is not empty (${used.map(([k, n]) => `${k}: ${n}`).join(', ')}).`);
  }
}

async function write(db: PrismaClient, data: Data) {
  const want = expected(data);
  await db.$transaction(
    async (tx) => {
      // Parents are linked afterwards so the insert order of categories does not matter.
      await tx.category.createMany({ data: want.categories.map((c) => ({ ...c, parentId: null })) });
      for (const c of want.categories) {
        if (c.parentId) {
          await tx.category.update({
            where: { id: c.id },
            data: { parentId: c.parentId, updatedAt: c.updatedAt },
          });
        }
      }
      await tx.product.createMany({
        data: want.products.map((p) => ({ ...p, attributes: p.attributes ?? Prisma.DbNull })),
      });
      for (const { products, ...collection } of want.collections) {
        await tx.collection.create({
          data: { ...collection, products: { connect: products.map(({ id }) => ({ id })) } },
        });
      }
      await tx.productVariant.createMany({ data: want.variants });
      await tx.productImage.createMany({ data: want.images });
      await tx.shippingMethod.createMany({ data: want.shipping });
      if (want.revision) {
        await tx.homepageConfiguration.deleteMany();
        await tx.homepageRevision.deleteMany({ where: { id: STARTER_REVISION } });
        const content = want.revision.content as Prisma.InputJsonValue;
        await tx.homepageRevision.create({ data: { ...want.revision, content } });
        await tx.homepageConfiguration.create({
          data: { id: 'default', draft: content, publishedRevisionId: want.revision.id },
        });
      }
    },
    { timeout: 120_000, maxWait: 30_000 },
  );
}

async function main() {
  const sourceUrl = url('SOURCE_DATABASE_URL');
  const targetUrl = url('TARGET_DATABASE_URL');
  if (describe(sourceUrl) === describe(targetUrl)) throw new Error('Source and target are the same.');

  const source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
  const target = new PrismaClient({ datasources: { db: { url: targetUrl } } });
  try {
    const data = await read(source);
    console.log(`Source: ${describe(sourceUrl)}\nTarget: ${describe(targetUrl)}`);
    console.table(counts(data));
    await assertEmpty(target);
    if (!process.argv.includes('--apply')) {
      console.log('Dry run: nothing written. Add --apply to copy.');
      return;
    }
    await write(target, data);

    const got = await read(target);
    const want = expected(data);
    const wrong = (Object.keys(want) as (keyof Data)[]).filter(
      (key) => JSON.stringify(got[key]) !== JSON.stringify(want[key]),
    );
    if (wrong.length) throw new Error(`Copied, but these differ from the source: ${wrong.join(', ')}`);
    console.log('Copied and verified row by row. No stock was copied: every size starts sold out.');
  } finally {
    await source.$disconnect();
    await target.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});
