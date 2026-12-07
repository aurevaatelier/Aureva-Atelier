import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Notification } from '@prisma/client';
import { Resend } from 'resend';
import type { Db } from '../cart/cart.service';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { renderEmail, senderFor } from './templates';
import type { EmailPayload, Sender, TemplateName } from './templates';

/** Something that can deliver one e-mail. Swapped for a fake in tests. */
export interface EmailSender {
  readonly enabled: boolean;
  send(msg: {
    to: string;
    subject: string;
    html: string;
    text: string;
    /** Notification id: also the provider idempotency key, so a retry cannot send twice. */
    ref: string;
    sender?: Sender;
  }): Promise<string | void>;
}
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

/** Resend delivery. Without RESEND_API_KEY it is disabled and queued mail simply waits. */
@Injectable()
export class ResendSender implements EmailSender {
  private readonly client: Resend | null;
  private readonly from: Record<Sender, string>;
  private readonly replyTo?: string;

  constructor(config: ConfigService<Env, true>) {
    const key = config.get('RESEND_API_KEY', { infer: true });
    this.client = key ? new Resend(key) : null;
    const fallback = config.get('EMAIL_FROM', { infer: true });
    this.from = {
      orders: config.get('EMAIL_FROM_ORDERS', { infer: true }) ?? fallback,
      account: config.get('EMAIL_FROM_ACCOUNT', { infer: true }) ?? fallback,
      admin: config.get('EMAIL_FROM_ADMIN', { infer: true }) ?? fallback,
    };
    this.replyTo = config.get('EMAIL_REPLY_TO', { infer: true });
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async send(msg: Parameters<EmailSender['send']>[0]) {
    if (!this.client) throw new Error('E-mail is not configured');
    const { data, error } = await this.client.emails.send(
      {
        from: this.from[msg.sender ?? 'account'],
        to: msg.to,
        ...(this.replyTo && { replyTo: this.replyTo }),
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        headers: { 'X-Entity-Ref-ID': msg.ref },
      },
      // The provider ignores a second request with the same key for 24 hours.
      { idempotencyKey: msg.ref },
    );
    if (error) throw new Error(`${error.name}: ${error.message}`);
    return data?.id;
  }
}

/** Provider limits (free plan: 100 a day). Waiting is the only cure, so no attempt is used up. */
const LIMIT_ERRORS = /daily_quota_exceeded|monthly_quota_exceeded|rate_limit_exceeded/;
/** Templates whose link carries a one-time secret. */
const SECRET_LINKS = new Set<string>([
  'password_reset',
  'email_verification',
  'admin_password_reset',
  'admin_invitation',
]);
/** After queuing, keep checking often for this long (covers the transaction committing). */
const BUSY_MS = 2 * 60_000;
/** Otherwise look only when a retry is due, or this often, so the database can sleep. */
const IDLE_MS = 30 * 60_000;

/** The queued data minus the one-time token, kept once the message no longer needs to be sent. */
function withoutSecrets(n: Notification): Prisma.InputJsonValue | undefined {
  if (!SECRET_LINKS.has(n.template)) return undefined;
  const payload = { ...(n.payload as Record<string, unknown>) };
  for (const key of ['orderUrl', 'ctaUrl']) {
    if (typeof payload[key] === 'string') payload[key] = (payload[key] as string).split('?')[0];
  }
  return payload as Prisma.InputJsonValue;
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
  private busyUntil = 0;
  private nextCheck = 0;
  private running = false;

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
      this.tick().catch((e) => this.logger.error(e));
    }, seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs on the timer, but touches the database only when there can be something to send. */
  private async tick(now = Date.now()): Promise<void> {
    if (this.running || !this.sender.enabled) return;
    if (now > this.busyUntil && now < this.nextCheck) return;
    this.running = true;
    try {
      await this.processDue();
      const next = await this.prisma.notification.findFirst({
        where: { status: 'PENDING' },
        orderBy: { nextAttemptAt: 'asc' },
        select: { nextAttemptAt: true },
      });
      this.nextCheck = Math.min(next?.nextAttemptAt.getTime() ?? Infinity, now + IDLE_MS);
    } finally {
      this.running = false;
    }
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
    this.busyUntil = Date.now() + BUSY_MS;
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
    const brand = {
      siteUrl: this.appUrl,
      contactEmail: this.config.get('EMAIL_REPLY_TO', { infer: true }),
    };
    for (const [index, n] of claimed.entries()) {
      try {
        const template = n.template as TemplateName;
        const mail = renderEmail(template, n.payload as unknown as EmailPayload, brand);
        const providerId = await this.sender.send({
          to: n.toEmail,
          ...mail,
          ref: n.id,
          sender: senderFor(template),
        });
        await this.prisma.notification.update({
          where: { id: n.id },
          data: {
            status: 'SENT',
            sentAt: new Date(),
            lastError: null,
            payload: withoutSecrets(n),
          },
        });
        if (providerId) this.logger.log(`e-mail ${n.id} (${n.template}) accepted as ${providerId}`);
        sent++;
      } catch (err) {
        const reason = (err instanceof Error ? err.message : String(err)).slice(0, 300);
        if (LIMIT_ERRORS.test(reason)) {
          // Everything still claimed would hit the same wall: put it all back for later.
          const wait = reason.includes('rate_limit') ? 60_000 : 3_600_000;
          await this.prisma.notification.updateMany({
            where: { id: { in: claimed.slice(index).map((c) => c.id) } },
            data: {
              attempts: { decrement: 1 },
              nextAttemptAt: new Date(now.getTime() + wait),
              lastError: reason,
            },
          });
          this.logger.warn('e-mail provider limit reached: queued messages will be sent later');
          break;
        }
        failed++;
        const giveUp = n.attempts >= max;
        // 1m, 2m, 4m, 8m ... capped at 1h
        const delayMs = Math.min(60_000 * 2 ** (n.attempts - 1), 3_600_000);
        await this.prisma.notification.update({
          where: { id: n.id },
          data: {
            status: giveUp ? 'FAILED' : 'PENDING',
            nextAttemptAt: new Date(now.getTime() + delayMs),
            lastError: reason,
            ...(giveUp && { payload: withoutSecrets(n) }),
          },
        });
        // Log the id and template only - never the recipient or message body.
        this.logger.warn(`e-mail ${n.id} (${n.template}) attempt ${n.attempts} failed`);
      }
    }
    return { sent, failed };
  }
}
