import { Injectable, NotFoundException } from '@nestjs/common';
import {
  REVIEW_REMINDER_BATCH,
  REVIEW_REMINDER_COOLDOWN_HOURS,
  REVIEW_REMINDER_MAX_SHOWS,
  REVIEW_REMINDER_WINDOW_DAYS,
  type ReviewReminderItem,
} from '@aureva/shared';
import type { Db } from '../cart/cart.service';
import { PrismaService } from '../prisma/prisma.service';

const HOUR = 3_600_000;
const cooldownFrom = (now: Date) => new Date(now.getTime() + REVIEW_REMINDER_COOLDOWN_HOURS * HOUR);

/**
 * Homepage "Your order has arrived" reminders. State lives in the database (not localStorage), so
 * "Maybe later" on a phone also quiets the laptop. Rules:
 * - created once per customer and product when an order is delivered (repeat events: no-op);
 * - due on the next homepage visit, then at most every 72 h, at most 3 times, for 30 days;
 * - completed the moment the customer reviews the product, wherever they do it.
 */
@Injectable()
export class ReviewRemindersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Inside the delivery transaction. Guests have no account, so they get no reminder. */
  async createForOrder(tx: Db, orderId: string): Promise<number> {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        userId: true,
        status: true,
        deliveredAt: true,
        items: { select: { id: true, variant: { select: { productId: true } } } },
      },
    });
    if (!order?.userId || !order.deliveredAt || order.status === 'CANCELLED') return 0;
    const userId = order.userId;
    const deliveredAt = order.deliveredAt;
    const byProduct = new Map<string, string>();
    for (const i of order.items) {
      if (i.variant && !byProduct.has(i.variant.productId))
        byProduct.set(i.variant.productId, i.id);
    }
    if (!byProduct.size) return 0;
    const reviewed = new Set(
      (
        await tx.review.findMany({
          where: { userId, productId: { in: [...byProduct.keys()] } },
          select: { productId: true },
        })
      ).map((r) => r.productId),
    );
    const expiresAt = new Date(deliveredAt.getTime() + REVIEW_REMINDER_WINDOW_DAYS * 24 * HOUR);
    const res = await tx.reviewReminder.createMany({
      data: [...byProduct]
        .filter(([productId]) => !reviewed.has(productId))
        .map(([productId, orderItemId]) => ({
          userId,
          productId,
          orderItemId,
          deliveredAt,
          expiresAt,
          nextReminderAt: deliveredAt,
        })),
      // (userId, productId) is unique: a repeated delivery event or a second order of the same
      // piece never creates another reminder.
      skipDuplicates: true,
    });
    return res.count;
  }

  /** Inside the review's transaction: the reminder for this product stops for good. */
  complete(tx: Db, userId: string, productId: string, now = new Date()) {
    return tx.reviewReminder.updateMany({
      where: { userId, productId, completedAt: null },
      data: { completedAt: now },
    });
  }

  /** Reminders to show now: only this customer's, only the fields the popup needs. */
  async due(userId: string, now = new Date()): Promise<ReviewReminderItem[]> {
    const rows = await this.prisma.reviewReminder.findMany({
      where: {
        userId,
        completedAt: null,
        expiresAt: { gt: now },
        nextReminderAt: { lte: now },
        shownCount: { lt: REVIEW_REMINDER_MAX_SHOWS },
        product: { status: 'ACTIVE' },
      },
      orderBy: [{ deliveredAt: 'desc' }, { id: 'asc' }],
      take: REVIEW_REMINDER_BATCH,
      select: {
        id: true,
        productId: true,
        deliveredAt: true,
        product: {
          select: {
            slug: true,
            name: true,
            images: { where: { isPrimary: true }, take: 1, select: { url: true } },
          },
        },
        orderItem: { select: { imageUrl: true, color: true, size: true } },
      },
    });
    if (!rows.length) return [];
    // Belt and braces: a review written before this reminder existed (or a pending one) also
    // completes it, so nobody is asked twice.
    const reviewed = new Set(
      (
        await this.prisma.review.findMany({
          where: { userId, productId: { in: rows.map((r) => r.productId) } },
          select: { productId: true },
        })
      ).map((r) => r.productId),
    );
    if (reviewed.size) {
      await this.prisma.reviewReminder.updateMany({
        where: { userId, productId: { in: [...reviewed] }, completedAt: null },
        data: { completedAt: now },
      });
    }
    return rows
      .filter((r) => !reviewed.has(r.productId))
      .map((r) => ({
        id: r.id,
        productId: r.productId,
        productSlug: r.product.slug,
        productName: r.product.name,
        imageUrl: r.orderItem?.imageUrl || r.product.images[0]?.url || null,
        color: r.orderItem?.color ?? null,
        size: r.orderItem?.size ?? null,
        deliveredAt: r.deliveredAt.toISOString(),
      }));
  }

  /**
   * The popup showed this reminder. Counts once per due period (a repeated call within the
   * cooldown, e.g. a double request, changes nothing) and starts the 72-hour cooldown, so a reload
   * or another device does not show it again straight away.
   */
  async shown(userId: string, id: string, now = new Date()) {
    const res = await this.prisma.reviewReminder.updateMany({
      where: {
        id,
        userId,
        completedAt: null,
        nextReminderAt: { lte: now },
        shownCount: { lt: REVIEW_REMINDER_MAX_SHOWS },
      },
      data: { shownCount: { increment: 1 }, lastShownAt: now, nextReminderAt: cooldownFrom(now) },
    });
    if (!res.count) await this.requireOwn(userId, id);
    return { counted: res.count === 1 };
  }

  /** "Maybe later" or the close icon: not again for 72 hours (on any device). */
  async dismiss(userId: string, ids: string[], now = new Date()) {
    const res = await this.prisma.reviewReminder.updateMany({
      where: { id: { in: ids }, userId, completedAt: null },
      data: { dismissedAt: now, nextReminderAt: cooldownFrom(now) },
    });
    return { dismissed: res.count };
  }

  /** Single-reminder form: someone else's (or a missing) reminder is a 404. */
  async dismissOne(userId: string, id: string, now = new Date()) {
    const res = await this.dismiss(userId, [id], now);
    if (!res.dismissed) await this.requireOwn(userId, id);
    return res;
  }

  /** Another customer's reminder is indistinguishable from a missing one. */
  private async requireOwn(userId: string, id: string) {
    const r = await this.prisma.reviewReminder.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!r) throw new NotFoundException('Reminder not found');
  }
}
