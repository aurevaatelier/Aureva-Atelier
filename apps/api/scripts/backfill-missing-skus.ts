import { Prisma, PrismaClient } from '@prisma/client';
import { autoSku, generateUniqueSku, suggestColourCode, suggestProductCode } from '../src/admin/sku';

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

async function main() {
  const [products, existing] = await Promise.all([
    prisma.product.findMany({ include: { variants: { include: { _count: { select: { orderItems: true } } } } } }),
    prisma.productVariant.findMany({ where: { sku: { not: null } }, select: { sku: true } }),
  ]);
  const used = new Set(existing.flatMap((row) => (row.sku ? [row.sku] : [])));
  const updates: { productId: string; productCode: string; variantId: string; sku: string; colorCode: string; name: string; color: string; size: string }[] = [];
  const blockers: string[] = [];

  for (const product of products) {
    const missing = product.variants.filter((variant) => !variant.sku);
    if (!missing.length) continue;
    const productCode = product.productCode ?? suggestProductCode(product.name);
    for (const variant of missing) {
      if (!variant.color || !variant.size) {
        blockers.push(`${product.name}: variant ${variant.id} has no colour or size`);
        continue;
      }
      if (variant._count.orderItems > 0) {
        blockers.push(`${product.name} ${variant.color} ${variant.size}: historical order reference`);
        continue;
      }
      const colorCode = variant.colorCode ?? suggestColourCode(variant.color);
      const sku = generateUniqueSku(autoSku(productCode, colorCode, variant.size), used);
      updates.push({ productId: product.id, productCode, variantId: variant.id, sku, colorCode, name: product.name, color: variant.color, size: variant.size });
    }
  }

  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', missingSkuCount: updates.length + blockers.length, generated: updates, blockers }, null, 2));
  if (blockers.length) throw new Error('Resolve the listed SKU audit blockers before applying changes.');
  if (!apply || !updates.length) return;

  await prisma.$transaction(async (tx) => {
    for (const row of updates) {
      await tx.product.updateMany({ where: { id: row.productId, productCode: null }, data: { productCode: row.productCode } });
      const result = await tx.productVariant.updateMany({
        where: { id: row.variantId, sku: null },
        data: { sku: row.sku, colorCode: row.colorCode },
      });
      if (result.count !== 1) throw new Error(`Variant ${row.variantId} changed during backfill; rerun the audit.`);
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

main().catch((error: unknown) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    console.error('A SKU was assigned concurrently. No partial updates were committed; rerun the audit.');
  } else console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
