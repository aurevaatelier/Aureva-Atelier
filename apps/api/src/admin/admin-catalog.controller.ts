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
import {
  updateInventorySchema,
  updatePricingSchema,
  type AdminProduct,
  type UpdateInventoryInput,
  type UpdatePricingInput,
} from '@aureva/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, AdminRoles } from './admin.guard';
import type { AdminRequest } from './admin.guard';

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

/** Catalogue management. Reading is open to any admin; writes need SUPER_ADMIN or MANAGER. */
@UseGuards(AdminGuard)
@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('products')
  async products(@Query('q') query?: string): Promise<{ items: AdminProduct[] }> {
    const q = query?.trim();
    const rows = await this.prisma.product.findMany({
      where: q ? { OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { variants: { some: { sku: { contains: q, mode: 'insensitive' } } } },
        { variants: { some: { color: { contains: q, mode: 'insensitive' } } } },
        { variants: { some: { size: { contains: q, mode: 'insensitive' } } } },
      ] } : undefined,
      orderBy: { createdAt: 'asc' },
      include: { variants: { include: { inventory: true } } },
    });
    return {
      items: rows.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        status: p.status,
        regularPrice: p.basePrice,
        salePrice: p.salePrice,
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
