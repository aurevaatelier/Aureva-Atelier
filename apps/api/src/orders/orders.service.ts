import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  ADMIN_CANCELLABLE,
  CUSTOMER_CANCELLABLE,
  ORDER_TRANSITIONS,
  canTransition,
  type AdminOrderDetail,
  type AdminOrderQuery,
  type AdminOrderRow,
  type AdminStatusInput,
  type OrderDetailView,
  type OrderStatus,
  type OrderSummaryView,
  type Paginated,
  type ReturnRequestInput,
} from '@aureva/shared';
import type { Db } from '../cart/cart.service';
import { BusinessError } from '../common/errors';
import type { Env } from '../config/env';
import { NotificationService } from '../notifications/notification.service';
import type { EmailPayload, TemplateName } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewsService } from '../reviews/reviews.service';
import { InventoryService } from './inventory.service';
import type { Actor } from './inventory.service';
import { orderDetailInclude, toOrderDetail, toOrderSummary, type OrderFull } from './order.mapper';

export interface Viewer {
  userId?: string | null;
  /** from the query string: anything (even an array) may arrive here at runtime */
  token?: unknown;
}

/** Constant-time comparison of a presented guest-order token with the stored one. */
function tokenMatches(presented: unknown, stored: string): boolean {
  if (typeof presented !== 'string' || presented.length === 0 || presented.length > 200)
    return false;
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(presented), digest(stored));
}

export interface AdminCtx {
  adminId: string;
  role: string;
  ip?: string;
  userAgent?: string;
}

interface TransitionOpts {
  reason?: string;
  shipment?: { carrier?: string; trackingNumber?: string; trackingUrl?: string };
}

/** Which e-mail (if any) announces a move into each status. */
const STATUS_MAIL: Partial<Record<OrderStatus, TemplateName>> = {
  CONFIRMED: 'order_confirmed',
  PROCESSING: 'order_processing',
  SHIPPED: 'order_shipped',
  OUT_FOR_DELIVERY: 'order_out_for_delivery',
  RETURN_APPROVED: 'return_approved',
  RETURN_REJECTED: 'return_rejected',
  RETURNED: 'order_returned',
  DELIVERED: 'order_delivered',
  CANCELLED: 'order_cancelled',
  RETURN_REQUESTED: 'return_requested',
};

const invalid = (from: string, to: string) =>
  new BusinessError(
    'INVALID_TRANSITION',
    `An order that is ${from.toLowerCase().replace(/_/g, ' ')} cannot be moved to ${to.toLowerCase().replace(/_/g, ' ')}.`,
  );

const csvCell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? '' : String(v);
  // Stop spreadsheet formula injection from customer-supplied text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const rupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * Everything that happens to an order after it is placed. One place owns every status change
 * (`transition`), so the rules - legal moves, stock, coupons, refunds, history, e-mail - cannot
 * drift between the customer and admin paths.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly mail: NotificationService,
    private readonly config: ConfigService<Env, true>,
    private readonly reviews: ReviewsService,
  ) {}

  private get windowDays(): number {
    return this.config.get('RETURN_WINDOW_DAYS', { infer: true });
  }

  // ───────────────────────── Creation hook ─────────────────────────

  /** Called by checkout inside its transaction once the order row exists. */
  async recordPlaced(
    tx: Db,
    order: {
      id: string;
      orderNumber: string;
      accessToken: string;
      userId: string | null;
      email: string;
    },
    status: OrderStatus,
    coupon: { id: string; discount: number } | null,
    payload: Omit<EmailPayload, 'orderNumber' | 'orderUrl'>,
  ): Promise<void> {
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: null,
        toStatus: status,
        actorType: order.userId ? 'CUSTOMER' : 'SYSTEM',
        actorId: order.userId,
        reason: 'Order placed',
      },
    });
    if (coupon) {
      await tx.couponUsage.create({
        data: {
          couponId: coupon.id,
          orderId: order.id,
          userId: order.userId,
          email: order.email,
          discount: coupon.discount,
        },
      });
    }
    await this.mail.enqueue(tx, {
      orderId: order.id,
      template: 'order_placed',
      to: order.email,
      payload: {
        ...payload,
        orderNumber: order.orderNumber,
        orderUrl: this.mail.orderUrl(order.orderNumber, order.userId ? null : order.accessToken),
      },
    });
  }

  // ───────────────────────── The one state machine ─────────────────────────

  /**
   * Moves an order to `to`, inside the caller's transaction. Locks the order row, so two requests
   * racing (double cancel, cancel vs. ship) are serialised and the loser sees the new status and
   * is rejected. Applies the side effects of the new status and writes the history row.
   */
  async transition(
    tx: Db,
    orderId: string,
    to: OrderStatus,
    actor: Actor,
    opts: TransitionOpts = {},
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        payments: { orderBy: { createdAt: 'desc' } },
        shippingAddress: true,
        couponUsages: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    const from = order.status as OrderStatus;
    if (!canTransition(from, to)) throw invalid(from, to);

    const now = new Date();
    const data: Prisma.OrderUpdateInput = { status: to };
    const payment = order.payments[0];

    switch (to) {
      case 'CONFIRMED':
        await this.inventory.commitHeld(tx, orderId, actor);
        break;

      case 'CANCELLED': {
        data.cancelledAt = now;
        data.cancelReason = opts.reason ?? null;
        await this.inventory.restore(tx, orderId, 'CANCEL_RESTOCK', actor, opts.reason);
        await this.releaseCoupon(tx, order.couponUsages, now);
        if (payment && (payment.status === 'PENDING' || payment.status === 'AUTHORIZED')) {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'FAILED', failureReason: 'Order cancelled' },
          });
        } else if (payment?.status === 'PAID') {
          await this.openRefund(
            tx,
            order,
            payment.id,
            payment.amount,
            opts.reason ?? 'Order cancelled',
          );
        }
        break;
      }

      case 'SHIPPED': {
        const s = opts.shipment ?? {};
        await tx.shipment.create({
          data: {
            orderId,
            carrier: s.carrier ?? null,
            trackingNumber: s.trackingNumber ?? null,
            trackingUrl: s.trackingUrl ?? null,
            status: 'IN_TRANSIT',
            shippedAt: now,
          },
        });
        break;
      }

      case 'OUT_FOR_DELIVERY':
        await tx.shipment.updateMany({
          where: { orderId, status: { in: ['PENDING', 'PICKED_UP', 'IN_TRANSIT'] } },
          data: { status: 'OUT_FOR_DELIVERY' },
        });
        break;

      case 'DELIVERED':
        data.deliveredAt = now;
        await tx.shipment.updateMany({
          where: { orderId, status: { not: 'DELIVERED' } },
          data: { status: 'DELIVERED', deliveredAt: now },
        });
        // Cash on delivery is collected by the courier at the door.
        if (payment?.method === 'COD' && payment.status === 'PENDING') {
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'PAID', paidAt: now },
          });
        }
        break;

      case 'RETURNED':
        await this.inventory.restore(
          tx,
          orderId,
          'RETURN_RESTOCK',
          actor,
          'Returned goods received',
        );
        await tx.returnRequest.updateMany({
          where: { orderId, status: 'APPROVED' },
          data: { status: 'RECEIVED' },
        });
        if (payment?.status === 'PAID') {
          await this.openRefund(tx, order, payment.id, payment.amount, 'Order returned');
        }
        break;

      default:
        break;
    }

    // Compare-and-set on the status we validated against: belt and braces on top of the row lock.
    const moved = await tx.order.updateMany({
      where: { id: orderId, status: from },
      data: data as Prisma.OrderUpdateManyMutationInput,
    });
    if (moved.count !== 1) throw invalid(from, to);

    await tx.orderStatusHistory.create({
      data: {
        orderId,
        fromStatus: from,
        toStatus: to,
        actorType: actor.type,
        actorId: actor.id ?? null,
        reason: opts.reason ?? null,
      },
    });

    // Review invitation e-mail and homepage review reminders (both idempotent per order/product).
    if (to === 'DELIVERED') await this.reviews.onOrderDelivered(tx, orderId);

    const template = STATUS_MAIL[to];
    if (template) {
      const ship = to === 'SHIPPED' ? opts.shipment : undefined;
      await this.queueMail(tx, order, template, {
        reason: opts.reason ?? null,
        carrier: ship?.carrier ?? null,
        trackingNumber: ship?.trackingNumber ?? null,
        trackingUrl: ship?.trackingUrl ?? null,
      });
    }
  }

  private async releaseCoupon(
    tx: Db,
    usages: { id: string; couponId: string; releasedAt: Date | null }[],
    now: Date,
  ): Promise<void> {
    for (const u of usages) {
      if (u.releasedAt) continue;
      const claimed = await tx.couponUsage.updateMany({
        where: { id: u.id, releasedAt: null },
        data: { releasedAt: now },
      });
      if (claimed.count === 1) {
        await tx.$executeRaw`UPDATE coupons SET "usedCount" = GREATEST("usedCount" - 1, 0) WHERE id = ${u.couponId}`;
      }
    }
  }

  /** Records that money must go back. Never marks it complete - only a provider confirmation does. */
  private async openRefund(
    tx: Db,
    order: {
      id: string;
      email: string;
      orderNumber: string;
      userId: string | null;
      accessToken: string;
      shippingAddress: { fullName: string };
    },
    paymentId: string,
    amount: number,
    reason: string,
  ): Promise<void> {
    const existing = await tx.refund.findFirst({
      where: { orderId: order.id, status: { not: 'FAILED' } },
    });
    if (existing) return;
    await tx.refund.create({
      data: { orderId: order.id, paymentId, amount, reason, status: 'REQUESTED' },
    });
    await this.mail.enqueue(tx, {
      orderId: order.id,
      template: 'refund_initiated',
      to: order.email,
      payload: {
        orderNumber: order.orderNumber,
        customerName: order.shippingAddress.fullName,
        refundAmount: amount,
        orderUrl: this.mail.orderUrl(order.orderNumber, order.userId ? null : order.accessToken),
      },
    });
  }

  private async queueMail(
    tx: Db,
    order: {
      id: string;
      email: string;
      orderNumber: string;
      userId: string | null;
      accessToken: string;
      grandTotal: number;
      shippingAddress: { fullName: string };
      items: {
        productName: string;
        color: string | null;
        size: string | null;
        quantity: number;
        lineTotal: number;
      }[];
    },
    template: TemplateName,
    extra: Partial<EmailPayload>,
  ): Promise<void> {
    await this.mail.enqueue(tx, {
      orderId: order.id,
      template,
      to: order.email,
      payload: {
        orderNumber: order.orderNumber,
        customerName: order.shippingAddress.fullName,
        grandTotal: order.grandTotal,
        items: order.items.map((i) => ({
          name: i.productName,
          detail: [i.color, i.size].filter(Boolean).join(' · '),
          quantity: i.quantity,
          lineTotal: i.lineTotal,
        })),
        orderUrl: this.mail.orderUrl(order.orderNumber, order.userId ? null : order.accessToken),
        ...extra,
      },
    });
  }

  // ───────────────────────── Customer ─────────────────────────

  async listForUser(
    userId: string,
    page: number,
    pageSize: number,
  ): Promise<Paginated<OrderSummaryView>> {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.order.count({ where: { userId } }),
      this.prisma.order.findMany({
        where: { userId },
        orderBy: { placedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { items: true, payments: { orderBy: { createdAt: 'desc' } } },
      }),
    ]);
    return { items: rows.map(toOrderSummary), total, page, pageSize };
  }

  /**
   * Finds an order by id or order number and checks the viewer may see it. "Missing" and "not
   * yours" are the same 404, so order numbers cannot be probed.
   */
  async findForViewer(ref: string, viewer: Viewer): Promise<OrderFull> {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: ref }, { orderNumber: ref }] },
      include: orderDetailInclude,
    });
    const allowed =
      order &&
      ((viewer.userId && order.userId === viewer.userId) ||
        tokenMatches(viewer.token, order.accessToken));
    if (!order || !allowed) throw new NotFoundException('Order not found');
    return order;
  }

  async getForViewer(ref: string, viewer: Viewer): Promise<OrderDetailView> {
    return toOrderDetail(await this.findForViewer(ref, viewer), this.windowDays);
  }

  async history(ref: string, viewer: Viewer) {
    const o = await this.findForViewer(ref, viewer);
    return { items: toOrderDetail(o, this.windowDays).timeline };
  }

  async cancelByCustomer(ref: string, userId: string, reason: string): Promise<OrderDetailView> {
    const owned = await this.findForViewer(ref, { userId });
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${owned.id} FOR UPDATE`;
        const fresh = await tx.order.findUniqueOrThrow({
          where: { id: owned.id },
          select: { status: true },
        });
        if (!CUSTOMER_CANCELLABLE.includes(fresh.status as OrderStatus)) {
          throw new BusinessError(
            'NOT_CANCELLABLE',
            'This order can no longer be cancelled online. Please contact us for help.',
          );
        }
        await this.transition(
          tx,
          owned.id,
          'CANCELLED',
          { type: 'CUSTOMER', id: userId },
          { reason },
        );
      },
      { timeout: 15_000 },
    );
    return this.getForViewer(owned.id, { userId });
  }

  async requestReturn(
    ref: string,
    userId: string,
    input: ReturnRequestInput,
  ): Promise<OrderDetailView> {
    const owned = await this.findForViewer(ref, { userId });
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${owned.id} FOR UPDATE`;
      const o = await tx.order.findUniqueOrThrow({
        where: { id: owned.id },
        select: { status: true, deliveredAt: true },
      });
      if (o.status !== 'DELIVERED') {
        throw new BusinessError('NOT_RETURNABLE', 'Only delivered orders can be returned.');
      }
      const end = o.deliveredAt ? o.deliveredAt.getTime() + this.windowDays * 86_400_000 : 0;
      if (end < Date.now()) {
        throw new BusinessError(
          'RETURN_WINDOW_CLOSED',
          `The ${this.windowDays}-day return window for this order has closed.`,
        );
      }
      const open = await tx.returnRequest.count({
        where: { orderId: owned.id, status: { in: ['REQUESTED', 'APPROVED'] } },
      });
      if (open > 0)
        throw new BusinessError('RETURN_EXISTS', 'A return is already open for this order.');
      await tx.returnRequest.create({
        data: { orderId: owned.id, reason: input.reason, details: input.details ?? null },
      });
      await this.transition(
        tx,
        owned.id,
        'RETURN_REQUESTED',
        { type: 'CUSTOMER', id: userId },
        { reason: input.reason },
      );
    });
    return this.getForViewer(owned.id, { userId });
  }

  async getReturn(ref: string, userId: string) {
    const o = await this.findForViewer(ref, { userId });
    const r = toOrderDetail(o, this.windowDays).returnRequest;
    if (!r) throw new NotFoundException('No return has been requested for this order');
    return r;
  }

  // ───────────────────────── Admin ─────────────────────────

  private audit(tx: Db, ctx: AdminCtx, action: string, orderId: string, metadata: object) {
    return tx.auditLog.create({
      data: {
        adminUserId: ctx.adminId,
        action,
        entityType: 'Order',
        entityId: orderId,
        metadata: metadata as Prisma.InputJsonValue,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
  }

  private adminWhere(q: Partial<AdminOrderQuery>): Prisma.OrderWhereInput {
    const where: Prisma.OrderWhereInput = {};
    if (q.q) {
      where.OR = [
        { orderNumber: { contains: q.q, mode: 'insensitive' } },
        { email: { contains: q.q, mode: 'insensitive' } },
        { phone: { contains: q.q } },
      ];
    }
    if (q.status) where.status = q.status;
    if (q.paymentStatus) where.payments = { some: { status: q.paymentStatus } };
    if (q.from || q.to) {
      where.placedAt = {
        ...(q.from && { gte: new Date(`${q.from}T00:00:00.000Z`) }),
        ...(q.to && { lte: new Date(`${q.to}T23:59:59.999Z`) }),
      };
    }
    return where;
  }

  async adminList(q: AdminOrderQuery): Promise<Paginated<AdminOrderRow>> {
    const where = this.adminWhere(q);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { placedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          items: true,
          payments: { orderBy: { createdAt: 'desc' } },
          shippingAddress: true,
          returnRequests: true,
        },
      }),
    ]);
    return {
      items: rows.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        paymentStatus: o.payments[0]?.status ?? null,
        paymentMethod: o.payments[0]?.method ?? null,
        customerName: o.shippingAddress.fullName,
        email: o.email,
        phone: o.phone,
        grandTotal: o.grandTotal,
        itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
        placedAt: o.placedAt.toISOString(),
        hasOpenReturn: o.returnRequests.some((r) => r.status === 'REQUESTED'),
      })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async adminGet(id: string): Promise<AdminOrderDetail> {
    const o = await this.prisma.order.findFirst({
      where: { OR: [{ id }, { orderNumber: id }] },
      include: {
        ...orderDetailInclude,
        notes: { orderBy: { createdAt: 'desc' } },
        reservations: true,
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    const adminIds = [
      ...new Set(o.notes.map((n) => n.adminUserId).filter((x): x is string => !!x)),
    ];
    const admins = adminIds.length
      ? await this.prisma.adminUser.findMany({
          where: { id: { in: adminIds } },
          select: { id: true, name: true },
        })
      : [];
    const nameOf = new Map(admins.map((a) => [a.id, a.name]));
    const base = toOrderDetail(o, this.windowDays);
    return {
      ...base,
      userId: o.userId,
      notes: o.notes.map((n) => ({
        id: n.id,
        body: n.body,
        by: n.adminUserId ? (nameOf.get(n.adminUserId) ?? null) : null,
        createdAt: n.createdAt.toISOString(),
      })),
      allowedTransitions: [...ORDER_TRANSITIONS[o.status as OrderStatus]],
      inventory: o.items.map((i) => ({
        variantId: i.variantId,
        quantity: i.quantity,
        reservation: o.reservations.find((r) => r.variantId === i.variantId)?.status ?? null,
      })),
    };
  }

  async adminSetStatus(
    id: string,
    input: AdminStatusInput,
    ctx: AdminCtx,
  ): Promise<AdminOrderDetail> {
    if (input.status === 'CANCELLED') return this.adminCancel(id, input.reason ?? '', ctx);
    if (input.status === 'RETURN_REQUESTED') {
      throw new BusinessError('NOT_ALLOWED', 'A return can only be requested by the customer.');
    }
    if (input.status === 'RETURN_APPROVED' || input.status === 'RETURN_REJECTED') {
      return this.adminDecideReturn(
        id,
        input.status === 'RETURN_APPROVED' ? 'APPROVE' : 'REJECT',
        input.reason,
        ctx,
      );
    }
    const order = await this.resolveId(id);
    await this.prisma.$transaction(
      async (tx) => {
        await this.transition(
          tx,
          order,
          input.status,
          { type: 'ADMIN', id: ctx.adminId },
          {
            reason: input.reason,
            shipment: {
              carrier: input.carrier,
              trackingNumber: input.trackingNumber,
              trackingUrl: input.trackingUrl,
            },
          },
        );
        await this.audit(tx, ctx, 'order.status', order, {
          to: input.status,
          reason: input.reason ?? null,
        });
      },
      { timeout: 15_000 },
    );
    return this.adminGet(order);
  }

  async adminCancel(id: string, reason: string, ctx: AdminCtx): Promise<AdminOrderDetail> {
    if (reason.trim().length < 3) {
      throw new BusinessError(
        'REASON_REQUIRED',
        'Please give a reason for cancelling this order.',
        undefined,
        HttpStatus.BAD_REQUEST,
      );
    }
    const order = await this.resolveId(id);
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order} FOR UPDATE`;
        const cur = await tx.order.findUniqueOrThrow({
          where: { id: order },
          select: { status: true },
        });
        if (!ADMIN_CANCELLABLE.includes(cur.status as OrderStatus)) {
          throw new BusinessError(
            'NOT_CANCELLABLE',
            'This order has already shipped or finished and can no longer be cancelled.',
          );
        }
        await this.transition(
          tx,
          order,
          'CANCELLED',
          { type: 'ADMIN', id: ctx.adminId },
          { reason },
        );
        await this.audit(tx, ctx, 'order.cancel', order, { reason });
      },
      { timeout: 15_000 },
    );
    return this.adminGet(order);
  }

  async adminDecideReturn(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    adminNote: string | undefined,
    ctx: AdminCtx,
  ): Promise<AdminOrderDetail> {
    const order = await this.resolveId(id);
    await this.prisma.$transaction(async (tx) => {
      const status: OrderStatus = decision === 'APPROVE' ? 'RETURN_APPROVED' : 'RETURN_REJECTED';
      await this.transition(
        tx,
        order,
        status,
        { type: 'ADMIN', id: ctx.adminId },
        { reason: adminNote },
      );
      await tx.returnRequest.updateMany({
        where: { orderId: order, status: 'REQUESTED' },
        data: {
          status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          adminNote: adminNote ?? null,
          decidedAt: new Date(),
        },
      });
      await this.audit(tx, ctx, `order.return.${decision.toLowerCase()}`, order, {
        adminNote: adminNote ?? null,
      });
    });
    return this.adminGet(order);
  }

  async adminAddNote(id: string, body: string, ctx: AdminCtx): Promise<AdminOrderDetail> {
    const order = await this.resolveId(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.orderNote.create({ data: { orderId: order, adminUserId: ctx.adminId, body } });
      await this.audit(tx, ctx, 'order.note', order, { length: body.length });
    });
    return this.adminGet(order);
  }

  /**
   * Records the payment provider's confirmation that a refund went through. This is the only way
   * a refund becomes COMPLETED - the application never assumes it.
   */
  async adminConfirmRefund(
    id: string,
    refundId: string,
    providerRefundId: string,
    ctx: AdminCtx,
  ): Promise<AdminOrderDetail> {
    const order = await this.resolveId(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        const refund = await tx.refund.findFirst({ where: { id: refundId, orderId: order } });
        if (!refund) throw new NotFoundException('Refund not found');
        const claimed = await tx.refund.updateMany({
          where: { id: refundId, status: { in: ['REQUESTED', 'PROCESSING'] } },
          data: { status: 'COMPLETED', providerRefundId, completedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new BusinessError(
            'REFUND_FINAL',
            'This refund has already been completed or has failed.',
          );
        }
        if (refund.paymentId) {
          await tx.payment.update({
            where: { id: refund.paymentId },
            data: { status: 'REFUNDED' },
          });
        }
        const o = await tx.order.findUniqueOrThrow({
          where: { id: order },
          include: { shippingAddress: true },
        });
        await this.mail.enqueue(tx, {
          orderId: order,
          template: 'refund_completed',
          to: o.email,
          payload: {
            orderNumber: o.orderNumber,
            customerName: o.shippingAddress.fullName,
            refundAmount: refund.amount,
            orderUrl: this.mail.orderUrl(o.orderNumber, o.userId ? null : o.accessToken),
          },
        });
        await this.audit(tx, ctx, 'order.refund.confirm', order, { refundId, providerRefundId });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BusinessError(
          'REFUND_REFERENCE_USED',
          'That provider refund reference is already recorded.',
        );
      }
      throw err;
    }
    return this.adminGet(order);
  }

  async adminExportCsv(q: Partial<AdminOrderQuery>, ctx: AdminCtx): Promise<string> {
    const rows = await this.prisma.order.findMany({
      where: this.adminWhere(q),
      orderBy: { placedAt: 'desc' },
      take: 10_000,
      include: { items: true, payments: { orderBy: { createdAt: 'desc' } }, shippingAddress: true },
    });
    const head = [
      'Order number',
      'Placed at',
      'Status',
      'Payment status',
      'Payment method',
      'Customer',
      'Email',
      'Phone',
      'City',
      'State',
      'PIN code',
      'Items',
      'Subtotal (INR)',
      'Discount (INR)',
      'Shipping (INR)',
      'Tax (INR)',
      'Total (INR)',
      'Coupon',
    ];
    const lines = [head.map(csvCell).join(',')];
    for (const o of rows) {
      lines.push(
        [
          o.orderNumber,
          o.placedAt.toISOString(),
          o.status,
          o.payments[0]?.status ?? '',
          o.payments[0]?.method ?? '',
          o.shippingAddress.fullName,
          o.email,
          o.phone,
          o.shippingAddress.city,
          o.shippingAddress.state,
          o.shippingAddress.pincode,
          o.items.reduce((n, i) => n + i.quantity, 0),
          rupees(o.subtotal),
          rupees(o.discountTotal),
          rupees(o.shippingTotal),
          rupees(o.taxTotal),
          rupees(o.grandTotal),
          o.couponCode ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    await this.prisma.auditLog.create({
      data: {
        adminUserId: ctx.adminId,
        action: 'order.export',
        entityType: 'Order',
        entityId: 'export',
        metadata: { rows: rows.length, filters: q } as unknown as Prisma.InputJsonValue,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
    return lines.join('\r\n') + '\r\n';
  }

  private async resolveId(ref: string): Promise<string> {
    const o = await this.prisma.order.findFirst({
      where: { OR: [{ id: ref }, { orderNumber: ref }] },
      select: { id: true },
    });
    if (!o) throw new NotFoundException('Order not found');
    return o.id;
  }
}
