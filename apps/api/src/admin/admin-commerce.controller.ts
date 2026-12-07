import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  adminCouponSchema,
  adminDeliverySchema,
  adminShippingSchema,
  type AdminCouponInput,
  type AdminDeliveryInput,
} from '@aureva/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { MaintenanceService } from '../maintenance/maintenance.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminGuard, Can } from './admin.guard';
import type { AdminRequest } from './admin.guard';

/** Shipping rates, coupons and housekeeping. Reads: any admin. Writes: SUPER_ADMIN / MANAGER. */
@UseGuards(AdminGuard)
@Can('settings.read')
@Controller('admin')
export class AdminCommerceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly maintenance: MaintenanceService,
  ) {}

  @Get('delivery-settings')
  @Can('shipping.read')
  async deliverySettings() {
    const row = await this.prisma.deliverySettings.findUnique({ where: { id: 'default' } });
    return {
      codEnabled: row?.codEnabled ?? true,
      allowedPinPrefixes: row?.allowedPinPrefixes ?? [],
      blockedPinPrefixes: row?.blockedPinPrefixes ?? [],
    };
  }

  @Put('delivery-settings')
  @Can('shipping.write')
  async updateDeliverySettings(
    @Body(new ZodValidationPipe(adminDeliverySchema)) body: AdminDeliveryInput,
    @Req() req: AdminRequest,
  ) {
    const before = await this.deliverySettings();
    await this.prisma.$transaction([
      this.prisma.deliverySettings.upsert({
        where: { id: 'default' },
        create: { id: 'default', ...body },
        update: body,
      }),
      this.audit(req, 'delivery.update', 'DeliverySettings', 'default', { before, after: body }),
    ]);
    return body;
  }

  @Get('shipping-methods')
  @Can('shipping.read')
  async shippingMethods() {
    return { items: await this.prisma.shippingMethod.findMany({ orderBy: { sortOrder: 'asc' } }) };
  }

  @Patch('shipping-methods/:id')
  @Can('shipping.write')
  async updateShipping(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminShippingSchema))
    body: { fee: number | null; freeAboveAmount: number | null },
    @Req() req: AdminRequest,
  ) {
    const before = await this.prisma.shippingMethod.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Shipping method not found');
    const [row] = await this.prisma.$transaction([
      this.prisma.shippingMethod.update({
        where: { id },
        data: { fee: body.fee, freeAboveAmount: body.freeAboveAmount },
      }),
      this.audit(req, 'shipping.update', 'ShippingMethod', id, {
        before: { fee: before.fee, freeAboveAmount: before.freeAboveAmount },
        after: body,
      }),
    ]);
    return row;
  }

  @Get('coupons')
  async coupons() {
    return { items: await this.prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } }) };
  }

  @Post('coupons')
  @Can('settings.write')
  async createCoupon(
    @Body(new ZodValidationPipe(adminCouponSchema)) body: AdminCouponInput,
    @Req() req: AdminRequest,
  ) {
    const [coupon] = await this.prisma.$transaction([
      this.prisma.coupon.create({
        data: {
          code: body.code.toUpperCase(),
          description: body.description,
          discountType: body.discountType,
          discountValue: body.discountValue,
          maxDiscount: body.maxDiscount ?? null,
          minOrderAmount: body.minOrderAmount ?? null,
          usageLimit: body.usageLimit ?? null,
          perUserLimit: body.perUserLimit ?? null,
          startsAt: body.startsAt ? new Date(body.startsAt) : null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          isActive: body.isActive,
        },
      }),
      this.audit(req, 'coupon.create', 'Coupon', body.code.toUpperCase(), body),
    ]);
    return coupon;
  }

  @Patch('coupons/:id')
  @Can('settings.write')
  async setCouponActive(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ isActive: z.boolean() }))) body: { isActive: boolean },
    @Req() req: AdminRequest,
  ) {
    const exists = await this.prisma.coupon.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException('Coupon not found');
    const [coupon] = await this.prisma.$transaction([
      this.prisma.coupon.update({ where: { id }, data: { isActive: body.isActive } }),
      this.audit(req, 'coupon.toggle', 'Coupon', id, body),
    ]);
    return coupon;
  }

  /** Release expired checkouts and mark stale bags abandoned right now. */
  @Post('maintenance/run')
  @Can('settings.admin')
  run() {
    return this.maintenance.runOnce();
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
