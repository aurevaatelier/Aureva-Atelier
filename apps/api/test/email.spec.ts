import { ConfigService } from '@nestjs/config';
import { NotificationService, ResendSender } from '../src/notifications/notification.service';
import { renderEmail, senderFor } from '../src/notifications/templates';
import { createCtx, type TestCtx } from './helpers';

describe('e-mail senders', () => {
  it.each([
    ['order_placed', 'orders'],
    ['order_shipped', 'orders'],
    ['return_rejected', 'orders'],
    ['refund_completed', 'orders'],
    ['email_verification', 'account'],
    ['password_reset', 'account'],
    ['review_invitation', 'account'],
    ['admin_invitation', 'admin'],
    ['admin_password_reset', 'admin'],
    ['admin_security_notice', 'admin'],
  ] as const)('%s goes out from the %s address', (template, sender) => {
    expect(senderFor(template)).toBe(sender);
  });

  it('sends with the matching From address, a reply-to and an idempotency key', async () => {
    const values: Record<string, string> = {
      RESEND_API_KEY: 're_test_not_a_real_key',
      EMAIL_FROM: 'Aureva Atelier <noreply@example.com>',
      EMAIL_FROM_ORDERS: 'Aureva Atelier <orders@example.com>',
      EMAIL_REPLY_TO: 'help@example.com',
    };
    const sender = new ResendSender({ get: (k: string) => values[k] } as unknown as ConfigService<never, true>);
    const send = jest.fn().mockResolvedValue({ data: { id: 'provider-1' }, error: null });
    (sender as unknown as { client: unknown }).client = { emails: { send } };
    const msg = { to: 'a@example.com', subject: 's', html: 'h', text: 't', ref: 'notification-1' };

    await expect(sender.send({ ...msg, sender: 'orders' })).resolves.toBe('provider-1');
    await sender.send({ ...msg, sender: 'admin' }); // no admin address configured: falls back

    expect(send.mock.calls[0][0]).toMatchObject({
      from: values.EMAIL_FROM_ORDERS,
      replyTo: values.EMAIL_REPLY_TO,
    });
    expect(send.mock.calls[0][1]).toEqual({ idempotencyKey: 'notification-1' });
    expect(send.mock.calls[1][0].from).toBe(values.EMAIL_FROM);
  });

  it('shows the logo and website links, and keeps shop links off administrator mail', () => {
    const brand = { siteUrl: 'https://shop.example.com/', contactEmail: 'help@example.com' };
    const order = renderEmail('order_placed', { orderNumber: 'AA-1', orderUrl: 'https://x.test/o' }, brand);
    expect(order.html).toContain('https://shop.example.com/brand/email-logo.png');
    expect(order.html).toContain('https://shop.example.com/contact');
    expect(order.html).toContain('mailto:help@example.com');
    expect(order.html).toContain('max-width:600px');
    const admin = renderEmail('admin_security_notice', { orderNumber: '', orderUrl: 'https://x.test/a' }, brand);
    expect(admin.html).not.toContain('https://shop.example.com/shop');
  });
});

/** A minute ahead: the database stamps new rows with its own clock, which may differ slightly. */
const soon = () => new Date(Date.now() + 60_000);

describe('e-mail outbox reliability', () => {
  let ctx: TestCtx;
  let mail: NotificationService;
  const queue = (template: 'password_reset' | 'order_placed', url: string) =>
    mail.enqueue(ctx.prisma, {
      orderId: null,
      template,
      to: 'customer@example.com',
      payload: { orderNumber: '', orderUrl: url, ctaUrl: url },
    });

  beforeAll(async () => {
    ctx = await createCtx();
    mail = ctx.app.get(NotificationService);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.prisma.notification.deleteMany();
    ctx.mail.sent.length = 0;
  });

  it('drops one-time tokens from the stored data once sent', async () => {
    await queue('password_reset', 'https://shop.example.com/reset?token=super-secret');
    await mail.processDue(soon());
    expect(ctx.mail.sent[0]!.html).toContain('super-secret');
    expect(ctx.mail.sent[0]!.sender).toBe('account');
    const row = await ctx.prisma.notification.findFirstOrThrow();
    expect(row.status).toBe('SENT');
    expect(JSON.stringify(row.payload)).not.toContain('super-secret');
  });

  it('keeps guest order links intact', async () => {
    await queue('order_placed', 'https://shop.example.com/order?token=guest');
    await mail.processDue(soon());
    const row = await ctx.prisma.notification.findFirstOrThrow();
    expect(JSON.stringify(row.payload)).toContain('token=guest');
  });

  it('waits out a provider limit without using up attempts', async () => {
    await queue('order_placed', 'https://shop.example.com/a');
    await queue('order_placed', 'https://shop.example.com/b');
    const send = jest
      .spyOn(ctx.mail, 'send')
      .mockRejectedValue(new Error('daily_quota_exceeded: You have reached your daily quota'));
    const now = soon();
    await expect(mail.processDue(now)).resolves.toEqual({ sent: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRestore();
    const rows = await ctx.prisma.notification.findMany();
    for (const row of rows) {
      expect(row).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(row.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime() + 3_000_000);
    }
  });

  it('never sends a delivered message twice', async () => {
    await queue('order_placed', 'https://shop.example.com/a');
    await Promise.all([mail.processDue(soon()), mail.processDue(soon())]);
    await mail.processDue(new Date(Date.now() + 86_400_000));
    expect(ctx.mail.sent).toHaveLength(1);
  });
});
