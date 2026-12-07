import { Controller, Get, Query } from '@nestjs/common';
import { deliveryCheckQuerySchema, type DeliveryCheck } from '@aureva/shared';
import { describeDays } from '../cart/pricing';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { DeliveryRulesService, NOT_SERVICEABLE_MESSAGE } from './delivery-rules.service';

/**
 * PIN code checker, driven by the rules the admin sets. Courier-level serviceability is not
 * integrated, so an accepted PIN is still confirmed by hand before dispatch. Charges and times come
 * straight from the configured shipping methods; an unset rate or delivery time is returned as null.
 */
@Public()
@Controller('delivery')
export class DeliveryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: DeliveryRulesService,
  ) {}

  @Get('check')
  async check(
    @Query(new ZodValidationPipe(deliveryCheckQuerySchema)) query: { pincode: string },
  ): Promise<DeliveryCheck> {
    if (!(await this.rules.serves(query.pincode))) {
      return {
        pincode: query.pincode,
        deliverable: false,
        message: NOT_SERVICEABLE_MESSAGE,
        methods: [],
      };
    }
    const methods = await this.prisma.shippingMethod.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    return {
      pincode: query.pincode,
      deliverable: true,
      message:
        'We deliver to this area. Courier coverage is confirmed before your order is dispatched.',
      methods: methods.map((m) => ({
        name: m.name,
        fee: m.fee,
        freeAbove: m.freeAboveAmount,
        estimatedDays: describeDays(m),
      })),
    };
  }
}
