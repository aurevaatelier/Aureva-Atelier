import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  placeOrderSchema,
  quoteSchema,
  type PlaceOrderInput,
  type QuoteInput,
} from '@aureva/shared';
import { identityOf } from '../cart/cart.controller';
import { Public } from '../common/decorators/public.decorator';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import type { MaybeAuthedRequest } from '../common/guards/optional-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ZodBody } from '../common/swagger';
import { CheckoutService } from './checkout.service';

@ApiTags('Checkout')
@Public()
@UseGuards(OptionalAuthGuard)
@Controller()
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get('checkout/config')
  config() {
    return this.checkout.getConfig();
  }

  /** The body carries contact, address and method choices only - never prices or totals. */
  @Post('checkout/orders')
  @HttpCode(201)
  @Throttle({ default: { limit: Number(process.env.CHECKOUT_THROTTLE_LIMIT) || 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Place the order. Idempotent on idempotencyKey; the body carries no prices.',
  })
  @ZodBody(placeOrderSchema)
  place(
    @Req() req: MaybeAuthedRequest,
    @Body(new ZodValidationPipe(placeOrderSchema)) body: PlaceOrderInput,
  ) {
    return this.checkout.placeOrder(identityOf(req), body);
  }

  /** Server-priced bag for the chosen delivery method, plus any problem with the address. */
  @Post('checkout/quote')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Totals for the current bag, calculated entirely on the server' })
  @ZodBody(quoteSchema)
  quote(
    @Req() req: MaybeAuthedRequest,
    @Body(new ZodValidationPipe(quoteSchema)) body: QuoteInput,
  ) {
    return this.checkout.quote(identityOf(req), body);
  }

  /** Dry run of "place order": reports everything that would stop it, changing nothing. */
  @Post('checkout/validate')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Validate bag, address and delivery without placing the order' })
  @ZodBody(quoteSchema)
  validate(
    @Req() req: MaybeAuthedRequest,
    @Body(new ZodValidationPipe(quoteSchema)) body: QuoteInput,
  ) {
    return this.checkout.validate(identityOf(req), body);
  }
}
