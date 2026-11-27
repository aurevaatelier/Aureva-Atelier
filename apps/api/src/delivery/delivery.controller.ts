import { Controller, Get, Query } from '@nestjs/common';
import { deliveryCheckQuerySchema, type DeliveryCheck } from '@aureva/shared';
import { describeDays } from '../cart/pricing';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

/**
 * PIN code checker. The business ships across India (its published offer), so every valid PIN is
 * accepted. Charges and times come straight from the configured shipping methods; nothing is
 * invented - an unset rate or delivery time is returned as null. Per-PIN courier serviceability
 * is not integrated yet.
 */
@Public()
@Controller('delivery')
export class DeliveryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('check')
  async check(
    @Query(new ZodValidationPipe(deliveryCheckQuerySchema)) query: { pincode: string },
  ): Promise<DeliveryCheck> {
    const methods = await this.prisma.shippingMethod.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    return {
      pincode: query.pincode,
      deliverable: true,
      message: 'We ship across India. The final delivery time is confirmed at checkout.',
      methods: methods.map((m) => ({
        name: m.name,
        fee: m.fee,
        freeAbove: m.freeAboveAmount,
        estimatedDays: describeDays(m),
      })),
    };
  }
}
