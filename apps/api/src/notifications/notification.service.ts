import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Notification } from '@prisma/client';
import { Resend } from 'resend';
import type { Db } from '../cart/cart.service';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { renderEmail } from './templates';
import type { EmailPayload, TemplateName } from './templates';

/** Something that can deliver one e-mail. Swapped for a fake in tests. */
export interface EmailSender {
  readonly enabled: boolean;
  send(msg: {
    to: string;
    subject: string;
    html: string;
    text: string;
    ref: string;
  }): Promise<void>;
}
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

/** Resend delivery. Without RESEND_API_KEY it is disabled and queued mail simply waits. */
@Injectable()
export class ResendSender implements EmailSender {
  private readonly client: Resend | null;
  private readonly from: string;

  constructor(config: ConfigService<Env, true>) {
    const key = config.get('RESEND_API_KEY', { infer: true });
    this.client = key ? new Resend(key) : null;
    this.from = config.get('EMAIL_FROM', { infer: true });
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async send(msg: { to: string; subject: string; html: string; text: string; ref: string }) {
    if (!this.client) throw new Error('E-mail is not configured');
    const { error } = await this.client.emails.send({
      from: this.from,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      headers: { 'X-Entity-Ref-ID': msg.ref },
    });
    if (error) throw new Error(`${error.name}: ${error.message}`);
  }
}

/**
 * Transactional outbox. Events are written to `notifications` inside the same database transaction
 * as the change that caused them, so an e-mail is never lost and never sent for a rolled-back
 * change. A worker delivers them with exponential back-off; failures never touch order processing.
 */
@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  onModuleInit(): void {
    const seconds = this.config.get('EMAIL_WORKER_INTERVAL_SECONDS', { infer: true });
    if (seconds <= 0) return;
    if (!this.sender.enabled) {
      this.logger.warn('RESEND_API_KEY is not set: order e-mails are queued but not sent.');
    }
    this.timer = setInterval(() => {
      this.processDue().catch((e) => this.logger.error(e));
    }, seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** false when no provider is configured (queued mail is then never delivered). */
  get emailEnabled(): boolean {
    return this.sender.enabled;
  }

  get appUrl(): string {
    return this.config.get('APP_URL', { infer: true }).replace(/\/$/, '');
  }

  orderUrl(orderNumber: string, accessToken?: string | null): string {
    return accessToken
      ? `${this.appUrl}/order-confirmation/${orderNumber}?token=${accessToken}`
      : `${this.appUrl}/account/orders`;
  }

  /** Absolute storefront URL for a path, e.g. /account/reviews. */
  siteUrl(path: string): string {
    return `${this.appUrl}${path}`;
  }

  /** Queue an e-mail. Call inside the transaction that changes the order. */
  async enqueue(
    tx: Db,
    input: { orderId: string | null; template: TemplateName; to: string; payload: EmailPayload },
  ): Promise<void> {
    await tx.notification.create({
      data: {
        orderId: input.orderId,
        template: input.template,
        toEmail: input.to,
        payload: input.payload as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /** Claims a batch of due notifications (SKIP LOCKED: safe with several workers) and sends them. */
  async processDue(now = new Date(), batch = 20): Promise<{ sent: number; failed: number }> {
    if (!this.sender.enabled) return { sent: 0, failed: 0 };
    const lease = new Date(now.getTime() + 2 * 60_000);
    const claimed = await this.prisma.$queryRaw<Notification[]>`
      UPDATE notifications SET attempts = attempts + 1, "nextAttemptAt" = ${lease}
      WHERE id IN (
        SELECT id FROM notifications
        WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now}
        ORDER BY "createdAt" LIMIT ${batch} FOR UPDATE SKIP LOCKED)
      RETURNING *`;
    const max = this.config.get('EMAIL_MAX_ATTEMPTS', { infer: true });
    let sent = 0;
    let failed = 0;
    for (const n of claimed) {
      try {
        const mail = renderEmail(n.template as TemplateName, n.payload as unknown as EmailPayload);
        await this.sender.send({ to: n.toEmail, ...mail, ref: n.id });
        await this.prisma.notification.update({
          where: { id: n.id },
          data: { status: 'SENT', sentAt: new Date(), lastError: null },
        });
        sent++;
      } catch (err) {
        failed++;
        const giveUp = n.attempts >= max;
        // 1m, 2m, 4m, 8m ... capped at 1h
        const delayMs = Math.min(60_000 * 2 ** (n.attempts - 1), 3_600_000);
        await this.prisma.notification.update({
          where: { id: n.id },
          data: {
            status: giveUp ? 'FAILED' : 'PENDING',
            nextAttemptAt: new Date(now.getTime() + delayMs),
            lastError: (err instanceof Error ? err.message : String(err)).slice(0, 300),
          },
        });
        // Log the id and template only - never the recipient or message body.
        this.logger.warn(`e-mail ${n.id} (${n.template}) attempt ${n.attempts} failed`);
      }
    }
    return { sent, failed };
  }
}
