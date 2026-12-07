import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../common/decorators/public.decorator';
import { CustomerGuard } from '../common/guards/customer.guard';
import { rl } from '../common/rate-limit';
import type { JwtPayload } from '../auth/jwt.strategy';
import type { Request } from 'express';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { WishlistService } from './wishlist.service';

const addSchema = z.object({
  productId: z.string().min(1).max(64),
  variantId: z.string().min(1).max(64).nullable().optional(),
});
const mergeSchema = z.object({
  items: z.array(addSchema).max(100),
});
type UserRequest = Request & { user: JwtPayload };
const CHANGE_THROTTLE = { default: { limit: rl(30), ttl: 60_000 } };
const MERGE_THROTTLE = { default: { limit: rl(10), ttl: 60_000 } };

@Controller('wishlist')
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  @UseGuards(CustomerGuard)
  get(@Req() req: UserRequest) {
    return this.wishlist.get(req.user.sub);
  }

  @Post('items')
  @UseGuards(CustomerGuard)
  @Throttle(CHANGE_THROTTLE)
  add(
    @Req() req: UserRequest,
    @Body(new ZodValidationPipe(addSchema)) body: z.infer<typeof addSchema>,
  ) {
    return this.wishlist.add(req.user.sub, body);
  }

  @Delete('items/:productId')
  @UseGuards(CustomerGuard)
  @Throttle(CHANGE_THROTTLE)
  remove(@Req() req: UserRequest, @Param('productId') productId: string) {
    return this.wishlist.remove(req.user.sub, productId);
  }

  @Post('merge')
  @UseGuards(CustomerGuard)
  @Throttle(MERGE_THROTTLE)
  merge(
    @Req() req: UserRequest,
    @Body(new ZodValidationPipe(mergeSchema)) body: z.infer<typeof mergeSchema>,
  ) {
    return this.wishlist.merge(req.user.sub, body.items);
  }

  @Delete()
  @UseGuards(CustomerGuard)
  clear(@Req() req: UserRequest) {
    return this.wishlist.clear(req.user.sub);
  }

  /** Public, active catalogue data for guest saved IDs; customer data is never read here. */
  @Public()
  @Get('guest-products')
  guestProducts(@Query('ids') ids?: unknown) {
    // ?ids=a,b and ?ids=a&ids=b are both accepted; anything else is treated as no ids.
    const raw = Array.isArray(ids) ? ids.filter((v) => typeof v === 'string').join(',') : ids;
    const list = typeof raw === 'string' ? raw.split(',').filter(Boolean) : [];
    return this.wishlist.guestProducts(list.slice(0, 100));
  }
}
