import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminCancelSchema,
  adminNoteSchema,
  adminOrderQuerySchema,
  adminRefundConfirmSchema,
  adminReturnDecisionSchema,
  adminStatusSchema,
  type AdminOrderQuery,
  type AdminStatusInput,
} from '@aureva/shared';
import type { z } from 'zod';
import { AdminGuard, AdminRoles } from '../admin/admin.guard';
import type { AdminRequest } from '../admin/admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ZodBody, ZodQueryDoc } from '../common/swagger';
import { OrdersService } from './orders.service';
import type { AdminCtx } from './orders.service';

const ctxOf = (req: AdminRequest): AdminCtx => ({
  adminId: req.admin.id,
  role: req.admin.role,
  ip: req.ip,
  userAgent: req.headers['user-agent'],
});

const QUERY_FIELDS = ['q', 'status', 'paymentStatus', 'from', 'to', 'page', 'pageSize'];

/**
 * Order management for staff. Reading is open to every active admin; changing anything needs
 * SUPER_ADMIN or MANAGER (SUPPORT may read and add internal notes). Every change is audit-logged.
 */
@ApiTags('Admin orders')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({ summary: 'Search and filter orders' })
  @ZodQueryDoc(QUERY_FIELDS)
  list(@Query(new ZodValidationPipe(adminOrderQuerySchema)) q: AdminOrderQuery) {
    return this.orders.adminList(q);
  }

  // Declared before ':id' so "export" is not read as an order id.
  @Get('export')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="aureva-orders.csv"')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Export matching orders as CSV (same filters as the list)' })
  @ZodQueryDoc(QUERY_FIELDS.slice(0, 5))
  export(
    @Req() req: AdminRequest,
    @Query(new ZodValidationPipe(adminOrderQuerySchema.partial())) q: Partial<AdminOrderQuery>,
  ) {
    return this.orders.adminExportCsv(q, ctxOf(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Full order detail incl. notes, history, refunds and stock' })
  one(@Param('id') id: string) {
    return this.orders.adminGet(id);
  }

  @Patch(':id/status')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  @ApiOperation({
    summary: 'Move an order to its next status (only legal transitions are accepted)',
  })
  @ZodBody(adminStatusSchema)
  status(
    @Req() req: AdminRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminStatusSchema)) body: AdminStatusInput,
  ) {
    return this.orders.adminSetStatus(id, body, ctxOf(req));
  }

  @Post(':id/notes')
  @AdminRoles('SUPER_ADMIN', 'MANAGER', 'SUPPORT')
  @ApiOperation({ summary: 'Add an internal note (never shown to the customer)' })
  @ZodBody(adminNoteSchema)
  note(
    @Req() req: AdminRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminNoteSchema)) body: { body: string },
  ) {
    return this.orders.adminAddNote(id, body.body, ctxOf(req));
  }

  @Post(':id/cancel')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  @ApiOperation({
    summary: 'Cancel an order: restores stock, releases the coupon, opens a refund if paid',
  })
  @ZodBody(adminCancelSchema)
  cancel(
    @Req() req: AdminRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminCancelSchema)) body: { reason: string },
  ) {
    return this.orders.adminCancel(id, body.reason, ctxOf(req));
  }

  @Post(':id/return-decision')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Approve or reject a customer return request' })
  @ZodBody(adminReturnDecisionSchema)
  returnDecision(
    @Req() req: AdminRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminReturnDecisionSchema))
    body: z.infer<typeof adminReturnDecisionSchema>,
  ) {
    return this.orders.adminDecideReturn(id, body.decision, body.adminNote, ctxOf(req));
  }

  @Post(':id/refunds/:refundId/confirm')
  @AdminRoles('SUPER_ADMIN', 'MANAGER')
  @ApiOperation({ summary: 'Record the payment provider confirmation that a refund was paid out' })
  @ZodBody(adminRefundConfirmSchema)
  confirmRefund(
    @Req() req: AdminRequest,
    @Param('id') id: string,
    @Param('refundId') refundId: string,
    @Body(new ZodValidationPipe(adminRefundConfirmSchema)) body: { providerRefundId: string },
  ) {
    return this.orders.adminConfirmRefund(id, refundId, body.providerRefundId, ctxOf(req));
  }
}
