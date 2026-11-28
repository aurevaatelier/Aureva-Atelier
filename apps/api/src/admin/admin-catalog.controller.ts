import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  adminProductListQuerySchema,
  updateInventorySchema,
  updatePricingSchema,
  type AdminProductList,
  type AdminProductListItem,
  type AdminProductListQuery,
  type UpdateInventoryInput,
  type UpdatePricingInput,
} from '@aureva/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminRoles } from './admin.guard';
import type { AdminRequest } from './admin.guard';

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

/** Stock across active variants: out (nothing available), low (any variant at/below its threshold). */
function stockOf(
  variants: {
    isActive: boolean;
    inventory: { quantity: number; reservedQuantity: number; lowStockThreshold: number } | null;
  }[],
): AdminProductListItem['stock'] {
  let available = 0;
  let low = false;
  for (const v of variants) {
    if (!v.isActive || !v.inventory) continue;
    const n = Math.max(0, v.inventory.quantity - v.inventory.reservedQuantity);
    available += n;
    if (n > 0 && n <= v.inventory.lowStockThreshold) low = true;
  }
  return { status: available === 0 ? 'out' : low ? 'low' : 'in', available };
}

/** Catalogue management. Reading is open to any admin; writes need SUPER_ADMIN or MANAGER. */
@UseGuards(AdminGuard)
@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The admin product list: search, filters and tab counts, paginated on the server so a large
   * catalogue is never sent whole. Every search word must match (partially, case-insensitively)
   * one of: name, product code, SKU, category, collection, colour or size.
   */
  @Get('products')
  async products(
    @Query(new ZodValidationPipe(adminProductListQuerySchema)) query: AdminProductListQuery,
  ): Promise<AdminProductList> {
    const { page, pageSize } = query;
    const words = (query.q ?? '').split(/\s+/).filter(Boolean).slice(0, 6);
    const has = (w: string) => ({ contains: w, mode: 'insensitive' as const });
    const variantFilter: Prisma.ProductVariantWhereInput = {
      ...(query.color && { color: { equals: query.color, mode: 'insensitive' } }),
      ...(query.size && { size: { equals: query.size, mode: 'insensitive' } }),
    };
    // Search and advanced filters (everything except the status/stock tabs).
    const base: Prisma.ProductWhereInput = {
      AND: [
        ...words.map((w): Prisma.ProductWhereInput => ({
          OR: [
            { name: has(w) },
            { productCode: has(w) },
            { category: { name: has(w) } },
            { collections: { some: { name: has(w) } } },
            {
              variants: {
                some: {
                  OR: [{ sku: has(w) }, { color: has(w) }, { size: has(w) }, { title: has(w) }],
                },
              },
            },
          ],
        })),
        ...(query.categoryId ? [{ categoryId: query.categoryId }] : []),
        ...(query.collectionId ? [{ collections: { some: { id: query.collectionId } } }] : []),
        ...(Object.keys(variantFilter).length ? [{ variants: { some: variantFilter } }] : []),
      ],
    };
    // "In stock": an active variant with more on hand than is reserved.
    const available: Prisma.ProductVariantWhereInput = {
      isActive: true,
      inventory: { quantity: { gt: this.prisma.inventory.fields.reservedQuantity } },
    };
    const inStock: Prisma.ProductWhereInput = { variants: { some: available } };
    const outOfStock: Prisma.ProductWhereInput = { variants: { none: available } };
    const where: Prisma.ProductWhereInput = {
      AND: [
        base,
        ...(query.status ? [{ status: query.status }] : []),
        ...(query.stock === 'in' ? [inStock] : query.stock === 'out' ? [outOfStock] : []),
      ],
    };

    const [total, rows, all, published, drafts, out] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          variants: { include: { inventory: true } },
          category: { select: { id: true, name: true } },
          collections: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } },
          images: { where: { isPrimary: true }, take: 1, select: { url: true } },
        },
      }),
      this.prisma.product.count({ where: base }),
      this.prisma.product.count({ where: { AND: [base, { status: 'ACTIVE' }] } }),
      this.prisma.product.count({ where: { AND: [base, { status: 'DRAFT' }] } }),
      this.prisma.product.count({ where: { AND: [base, outOfStock] } }),
    ]);
    return {
      total,
      page,
      pageSize,
      counts: { all, published, drafts, outOfStock: out },
      items: rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        status: p.status,
        regularPrice: p.basePrice,
        salePrice: p.salePrice,
        productCode: p.productCode,
        imageUrl: p.images[0]?.url ?? null,
        category: p.category,
        collections: p.collections,
        stock: stockOf(p.variants),
        variants: [...p.variants]
          .sort(
            (a, b) =>
              (a.color ?? '').localeCompare(b.color ?? '') ||
              SIZE_ORDER.indexOf(a.size ?? '') - SIZE_ORDER.indexOf(b.size ?? ''),
          )
          .map((v) => ({
            id: v.id,
            sku: v.sku,
            color: v.color,
            title: v.title,
            size: v.size,
            sizeNumber: v.sizeNumber,
            quantity: v.inventory?.quantity ?? null,
            reservedQuantity: v.inventory?.reservedQuantity ?? 0,
          })),
      })),
    };
  }

  @Patch('products/:id/pricing')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  async updatePricing(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePricingSchema)) body: UpdatePricingInput,
    @Req() req: AdminRequest,
  ) {
    const before = await this.prisma.product.findUnique({
      where: { id },
      select: { basePrice: true, salePrice: true },
    });
    if (!before) throw new NotFoundException('Product not found');

    const [product] = await this.prisma.$transaction([
      this.prisma.product.update({
        where: { id },
        data: { basePrice: body.regularPrice, salePrice: body.salePrice },
        select: { id: true, basePrice: true, salePrice: true },
      }),
      this.audit(req, 'product.pricing.update', 'Product', id, { before, after: body }),
    ]);
    return { id: product.id, regularPrice: product.basePrice, salePrice: product.salePrice };
  }

  /** Sets the on-hand quantity for one colour x size. Creates the inventory row on first set. */
  @Put('variants/:id/inventory')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  async setInventory(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateInventorySchema)) body: UpdateInventoryInput,
    @Req() req: AdminRequest,
  ) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id },
      select: { id: true, sku: true },
    });
    if (!variant) throw new NotFoundException('Variant not found');

    const existing = await this.prisma.inventory.findUnique({ where: { variantId: id } });
    if (existing && body.quantity < existing.reservedQuantity) {
      throw new BadRequestException(
        `Quantity cannot be below the ${existing.reservedQuantity} units currently reserved`,
      );
    }

    const [inv] = await this.prisma.$transaction([
      this.prisma.inventory.upsert({
        where: { variantId: id },
        update: { quantity: body.quantity },
        create: { variantId: id, quantity: body.quantity },
      }),
      this.audit(req, 'inventory.set', 'ProductVariant', id, {
        sku: variant.sku,
        before: existing?.quantity ?? null,
        after: body.quantity,
      }),
      // Stock ledger: every change to on-hand stock is recorded, manual ones included.
      this.prisma.inventoryTransaction.create({
        data: {
          variantId: id,
          type: 'ADJUSTMENT',
          delta: body.quantity - (existing?.quantity ?? 0),
          balance: body.quantity,
          note: 'Manual stock update',
          actorType: 'ADMIN',
          actorId: req.admin.id,
        },
      }),
    ]);
    return { variantId: id, sku: variant.sku, quantity: inv.quantity };
  }

  private audit(
    req: AdminRequest,
    action: string,
    entityType: string,
    entityId: string,
    metadata: object,
  ) {
    return this.prisma.auditLog.create({
      data: {
        adminUserId: req.admin.id,
        action,
        entityType,
        entityId,
        metadata,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });
  }
}
