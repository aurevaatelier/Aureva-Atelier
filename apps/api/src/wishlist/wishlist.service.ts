import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { productInclude, toProductSummary } from '../catalog/catalog.mapper';
import { PrismaService } from '../prisma/prisma.service';

const wishlistInclude = {
  product: {
    include: {
      ...productInclude,
      collections: { where: { isActive: true }, select: { name: true, slug: true }, take: 1 },
    },
  },
  variant: { select: { id: true, size: true, color: true, title: true } },
} satisfies Prisma.WishlistInclude;

type WishlistInput = { productId: string; variantId?: string | null };
type WishlistRow = Prisma.WishlistGetPayload<{ include: typeof wishlistInclude }>;

@Injectable()
export class WishlistService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { userId, product: { status: 'ACTIVE' } },
      orderBy: { createdAt: 'desc' },
      include: wishlistInclude,
    });
    return { items: rows.map((row) => this.view(row)) };
  }

  async add(userId: string, input: WishlistInput) {
    await this.validate(input);
    await this.prisma.wishlist.upsert({
      where: { userId_productId: { userId, productId: input.productId } },
      create: { userId, productId: input.productId, variantId: input.variantId ?? null },
      update: { variantId: input.variantId ?? null },
    });
    return this.get(userId);
  }

  async merge(userId: string, items: WishlistInput[]) {
    const unique = new Map<string, WishlistInput>();
    for (const item of items) if (!unique.has(item.productId)) unique.set(item.productId, item);
    const inputs = [...unique.values()];
    const products = inputs.length
      ? await this.prisma.product.findMany({
          where: { id: { in: inputs.map((item) => item.productId) }, status: 'ACTIVE' },
          select: { id: true },
        })
      : [];
    const valid = new Set(products.map((product) => product.id));
    await this.prisma.$transaction(async (tx) => {
      for (const item of inputs) {
        if (!valid.has(item.productId)) continue;
        const variant = item.variantId
          ? await tx.productVariant.findFirst({
              where: { id: item.variantId, productId: item.productId, isActive: true },
              select: { id: true },
            })
          : null;
        await tx.wishlist.upsert({
          where: { userId_productId: { userId, productId: item.productId } },
          create: { userId, productId: item.productId, variantId: variant?.id ?? null },
          update: {},
        });
      }
    });
    return this.get(userId);
  }

  async remove(userId: string, productId: string) {
    await this.prisma.wishlist.deleteMany({ where: { userId, productId } });
    return this.get(userId);
  }

  async clear(userId: string) {
    await this.prisma.wishlist.deleteMany({ where: { userId } });
    return { items: [] };
  }

  async guestProducts(ids: string[]) {
    if (!ids.length) return { items: [] };
    const rows = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(ids)] }, status: 'ACTIVE' },
      include: {
        ...productInclude,
        collections: { where: { isActive: true }, select: { name: true, slug: true }, take: 1 },
      },
    });
    return { items: rows.map((product) => this.productView(product, null)) };
  }

  private async validate(input: WishlistInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: input.productId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product is unavailable');
    return this.validVariant(this.prisma, input);
  }

  private async validVariant(db: PrismaService | Prisma.TransactionClient, input: WishlistInput) {
    if (!input.variantId) return null;
    const variant = await db.productVariant.findFirst({
      where: { id: input.variantId, productId: input.productId, isActive: true },
      select: { id: true },
    });
    if (!variant) throw new BadRequestException('Choose a valid variant for this product');
    return variant.id;
  }

  private view(row: WishlistRow) {
    return { ...this.productView(row.product, row.variant), createdAt: row.createdAt };
  }

  private productView(product: WishlistRow['product'], variant: WishlistRow['variant']) {
    return {
      product: toProductSummary(product),
      collection: product.collections[0] ?? null,
      variant,
      variants: product.variants.map((v) => ({
        id: v.id,
        size: v.size,
        color: v.color,
        title: v.title,
        priceOverride: v.priceOverride,
        sku: v.sku,
        available: v.inventory
          ? Math.max(v.inventory.quantity - v.inventory.reservedQuantity, 0)
          : null,
        active: v.isActive && v.sku !== null,
      })),
    };
  }
}
