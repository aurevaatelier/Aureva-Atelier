import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { BusinessError } from '../common/errors';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Housekeeping for abandoned checkouts:
 *  - PENDING orders whose stock reservation has expired are cancelled and their stock released.
 *    (Cash-on-delivery orders commit stock immediately; this protects online-payment orders that
 *    hold stock while the customer pays.)
 *  - Bags untouched for CART_ABANDON_DAYS are marked ABANDONED.
 * Runs on a timer and can be triggered by an admin.
 */
export const LOGIN_FAILURE_RETENTION_DAYS = 90;

@Injectable()
export class MaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaintenanceService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly orders: OrdersService,
  ) {}

  onModuleInit(): void {
    const seconds = this.config.get('MAINTENANCE_INTERVAL_SECONDS', { infer: true });
    if (seconds <= 0) return;
    this.timer = setInterval(() => {
      this.runOnce().catch((e) => this.logger.error(e));
    }, seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runOnce(
    now = new Date(),
  ): Promise<{ releasedOrders: number; abandonedCarts: number; prunedLoginFailures: number }> {
    const expired = await this.prisma.order.findMany({
      where: { status: 'PENDING', reservationExpiresAt: { lt: now } },
      select: { id: true },
    });
    let releasedOrders = 0;
    for (const { id } of expired) {
      // The shared state machine does the release: it locks the order, re-checks it is still
      // PENDING, frees the held stock, gives the coupon use back and fails the payment.
      const done = await this.prisma
        .$transaction((tx) =>
          this.orders
            .transition(tx, id, 'CANCELLED', { type: 'SYSTEM' }, { reason: 'Checkout expired' })
            .then(() => true),
        )
        .catch((e: unknown) => {
          // Paid or cancelled meanwhile: nothing to release.
          if (e instanceof BusinessError && e.code === 'INVALID_TRANSITION') return false;
          throw e;
        });
      if (done) releasedOrders++;
    }

    const days = this.config.get('CART_ABANDON_DAYS', { infer: true });
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const abandoned = await this.prisma.cart.updateMany({
      where: { status: 'ACTIVE', updatedAt: { lt: cutoff } },
      data: { status: 'ABANDONED' },
    });
    // Sign-in failure records only drive the 15-minute lockout; keep 90 days for investigations.
    const pruned = await this.prisma.auditLog.deleteMany({
      where: {
        action: 'auth.login_failed',
        entityType: 'LoginAttempt',
        createdAt: { lt: new Date(now.getTime() - LOGIN_FAILURE_RETENTION_DAYS * 86_400_000) },
      },
    });
    if (releasedOrders || abandoned.count) {
      this.logger.log(
        `released ${releasedOrders} expired order(s), abandoned ${abandoned.count} cart(s)`,
      );
    }
    return { releasedOrders, abandonedCarts: abandoned.count, prunedLoginFailures: pruned.count };
  }
}
