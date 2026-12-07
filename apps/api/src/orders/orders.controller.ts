import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  cancelOrderSchema,
  returnRequestSchema,
  type CancelOrderInput,
  type ReturnRequestInput,
} from '@aureva/shared';
import type { Request } from 'express';
import { CustomerGuard } from '../common/guards/customer.guard';
import type { JwtPayload } from '../auth/jwt.strategy';
import { Public } from '../common/decorators/public.decorator';
import { OptionalAuthGuard } from '../common/guards/optional-auth.guard';
import type { MaybeAuthedRequest } from '../common/guards/optional-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ZodBody, ZodQueryDoc } from '../common/swagger';
import { GuestOrderLinkingService } from './guest-order-linking.service';
import { OrdersService } from './orders.service';

type UserRequest = Request & { user: JwtPayload };

const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

/**
 * A customer's own orders. Every handler resolves the order through `findForViewer`, which only
 * matches orders owned by the caller (or, for the confirmation page, a guest holding the order's
 * secret token) - there is no way to read someone else's order by guessing an id.
 */
@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly linking: GuestOrderLinkingService,
  ) {}

  @Get()
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List my orders (newest first)' })
  @ZodQueryDoc(['page', 'pageSize'])
  list(
    @Req() req: UserRequest,
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
  ) {
    return this.listAndLink(req.user.sub, q.page, q.pageSize);
  }

  /**
   * Order history retrieval also links: guest orders placed with the customer's verified address
   * (on any device, any time ago) are added first, so they are in this very response. A linking
   * failure never fails the listing.
   */
  private async listAndLink(userId: string, page: number, pageSize: number) {
    await this.linking.linkForUser(userId, 'account').catch(() => 0);
    return this.orders.listForUser(userId, page, pageSize);
  }

  /** Signed-in owner, or a guest with the `token` from their confirmation link. */
  @Public()
  @UseGuards(OptionalAuthGuard)
  @Get(':ref')
  @ApiOperation({ summary: 'Order details, by id or order number (owner, or guest with ?token=)' })
  one(@Req() req: MaybeAuthedRequest, @Param('ref') ref: string, @Query('token') token?: string) {
    return this.orders.getForViewer(ref, { userId: req.user?.sub ?? null, token });
  }

  @Public()
  @UseGuards(OptionalAuthGuard)
  @Get(':ref/history')
  @ApiOperation({ summary: 'Status history of an order' })
  history(
    @Req() req: MaybeAuthedRequest,
    @Param('ref') ref: string,
    @Query('token') token?: string,
  ) {
    return this.orders.history(ref, { userId: req.user?.sub ?? null, token });
  }

  @Post(':ref/cancel')
  @HttpCode(200)
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Cancel my order (only before it is packed)' })
  @ZodBody(cancelOrderSchema)
  cancel(
    @Req() req: UserRequest,
    @Param('ref') ref: string,
    @Body(new ZodValidationPipe(cancelOrderSchema)) body: CancelOrderInput,
  ) {
    return this.orders.cancelByCustomer(ref, req.user.sub, body.reason);
  }

  @Post(':ref/return')
  @HttpCode(201)
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a return for a delivered order (within the return window)' })
  @ZodBody(returnRequestSchema)
  requestReturn(
    @Req() req: UserRequest,
    @Param('ref') ref: string,
    @Body(new ZodValidationPipe(returnRequestSchema)) body: ReturnRequestInput,
  ) {
    return this.orders.requestReturn(ref, req.user.sub, body);
  }

  @Get(':ref/return')
  @UseGuards(CustomerGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The return request for my order' })
  getReturn(@Req() req: UserRequest, @Param('ref') ref: string) {
    return this.orders.getReturn(ref, req.user.sub);
  }
}
