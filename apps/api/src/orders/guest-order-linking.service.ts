import { Injectable, Logger } from '@nestjs/common';
import { REVIEW_REMINDER_WINDOW_DAYS } from '@aureva/shared';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewRemindersService } from '../reviews/review-reminders.service';

export type LinkTrigger = 'email_verified' | 'login' | 'account';

/**
 * Attaches guest orders (placed without signing in) to the customer whose account owns the same,
 * VERIFIED e-mail address.
 *
 * Security rules:
 * - The customer and the address are read from the database by user id (taken from the verified
 *   token or session on the server) - never from anything the browser sends.
 * - Nothing happens unless `emailVerifiedAt` is set, i.e. the customer proved they read that inbox.
 *   That inbox already received each guest order's confirmation link (with its access token), so
 *   linking grants nothing the address owner did not already have.
 * - Only orders with `userId IS NULL` are touched. An order that belongs to anyone is never moved,
 *   and the conditional UPDATE makes concurrent or repeated runs safe and idempotent.
 */
@Injectable()
export class GuestOrderLinkingService {
  private readonly logger = new Logger(GuestOrderLinkingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: ReviewRemindersService,
  ) {}

  /** Returns how many orders were linked by THIS call (0 when nothing was waiting). */
  async linkForUser(userId: string, trigger: LinkTrigger): Promise<number> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, status: true, emailVerifiedAt: true },
    });
    if (!user || user.status !== 'ACTIVE' || !user.emailVerifiedAt) return 0;
    // Same rule as registration and checkout (emailSchema: trim + lower-case).
    const email = user.email.trim().toLowerCase();

    // Cheap pre-check so ordinary logins do not open a transaction.
    // Matching ignores case and surrounding whitespace in the stored checkout address, however old
    // the order is (served by orders_guest_email_norm_idx).
    const counted = await this.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM orders WHERE "userId" IS NULL AND lower(btrim(email)) = ${email}`;
    if (!counted[0] || counted[0].n === 0n) return 0;

    const linked = await this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        // Atomic claim: a row another request (or another customer) already owns no longer
        // matches "userId IS NULL", so it is skipped rather than overwritten.
        const rows = await tx.$queryRaw<{ id: string; orderNumber: string }[]>`
          UPDATE orders SET "userId" = ${user.id}, "linkedAt" = ${now}, "updatedAt" = ${now}
          WHERE "userId" IS NULL AND lower(btrim(email)) = ${email}
          RETURNING id, "orderNumber"`;
        if (!rows.length) return rows;
        const ids = rows.map((r) => r.id);

        // The coupon ledger follows its order (per-customer limits count by user id).
        await tx.couponUsage.updateMany({
          where: { orderId: { in: ids }, userId: null },
          data: { userId: user.id },
        });

        await tx.auditLog.createMany({
          data: rows.map((r) => ({
            adminUserId: null,
            action: 'order.guest_linked',
            entityType: 'order',
            entityId: r.id,
            metadata: { userId: user.id, orderNumber: r.orderNumber, trigger },
          })),
        });

        // Delivered orders still inside the review window get the usual homepage reminder.
        const windowStart = new Date(now.getTime() - REVIEW_REMINDER_WINDOW_DAYS * 86_400_000);
        const recent = await tx.order.findMany({
          where: {
            id: { in: ids },
            deliveredAt: { gt: windowStart },
            status: { not: 'CANCELLED' },
          },
          select: { id: true },
        });
        for (const o of recent) await this.reminders.createForOrder(tx, o.id);
        return rows;
      },
      { timeout: 15_000 },
    );

    if (linked.length) {
      // Ids only - no e-mail address in logs.
      this.logger.log(`linked ${linked.length} guest order(s) to user ${user.id} (${trigger})`);
    }
    return linked.length;
  }
}
