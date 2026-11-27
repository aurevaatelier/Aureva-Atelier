import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { cartAddSchema, cartUpdateSchema, couponCodeSchema, type CartView } from '@aureva/shared';
import { Public } from '../common/decorators/public.decorator';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import type { MaybeAuthedRequest } from '../common/guards/optional-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CartService } from './cart.service';
import type { Identity } from './cart.service';

export function identityOf(req: MaybeAuthedRequest): Identity {
  const token = req.headers['x-cart-token'];
  return {
    userId: req.user?.sub ?? null,
    cartToken: typeof token === 'string' && token ? token : null,
  };
}

/**
 * The bag. Works for guests (identified by the X-Cart-Token the API hands out) and for signed-in
 * customers (their cart persists on the server). Every response is the full server-priced view.
 */
@Public()
@UseGuards(OptionalAuthGuard)
@Controller('cart')
export class CartController {
  constructor(private readonly cart: CartService) {}

  @Get()
  get(@Req() req: MaybeAuthedRequest, @Query('method') method?: string): Promise<CartView> {
    return this.cart.view(identityOf(req), method);
  }

  @Post('items')
  add(
    @Req() req: MaybeAuthedRequest,
    @Body(new ZodValidationPipe(cartAddSchema)) body: { variantId: string; quantity: number },
    @Query('method') method?: string,
  ): Promise<CartView> {
    return this.cart.add(identityOf(req), body.variantId, body.quantity, method);
  }

  @Patch('items/:itemId')
  update(
    @Req() req: MaybeAuthedRequest,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(cartUpdateSchema)) body: { quantity?: number; variantId?: string },
    @Query('method') method?: string,
  ): Promise<CartView> {
    return this.cart.update(identityOf(req), itemId, body, method);
  }

  @Delete('items/:itemId')
  remove(
    @Req() req: MaybeAuthedRequest,
    @Param('itemId') itemId: string,
    @Query('method') method?: string,
  ): Promise<CartView> {
    return this.cart.remove(identityOf(req), itemId, method);
  }

  @Post('coupon')
  applyCoupon(
    @Req() req: MaybeAuthedRequest,
    @Body(new ZodValidationPipe(couponCodeSchema)) body: { code: string },
    @Query('method') method?: string,
  ): Promise<CartView> {
    return this.cart.applyCoupon(identityOf(req), body.code, method);
  }

  @Delete('coupon')
  removeCoupon(
    @Req() req: MaybeAuthedRequest,
    @Query('method') method?: string,
  ): Promise<CartView> {
    return this.cart.removeCoupon(identityOf(req), method);
  }
}
