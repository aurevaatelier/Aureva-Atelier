/** Branded transactional e-mail. Pure functions: easy to test, no I/O. */

export type TemplateName =
  | 'order_placed'
  | 'order_confirmed'
  | 'order_processing'
  | 'order_shipped'
  | 'order_delivered'
  | 'order_cancelled'
  | 'return_requested'
  | 'refund_initiated'
  | 'refund_completed'
  | 'password_reset'
  | 'email_verification'
  | 'review_invitation'
  | 'review_submitted'
  | 'review_published'
  | 'review_rejected'
  | 'review_response'
  | 'admin_invitation'
  | 'admin_password_reset'
  | 'admin_security_notice';

export interface EmailItem {
  name: string;
  detail: string;
  quantity: number;
  lineTotal: number;
}

export interface EmailPayload {
  orderNumber: string;
  customerName?: string;
  items?: EmailItem[];
  grandTotal?: number;
  paymentMethod?: string;
  trackingUrl?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  reason?: string | null;
  refundAmount?: number;
  orderUrl: string;
  /** product(s) a review e-mail is about */
  productNames?: string[];
  /** button override (review e-mails link to the account, not the order) */
  ctaUrl?: string;
  ctaLabel?: string;
  /** an admin's public reply to a review */
  response?: string | null;
}

export interface Rendered {
  subject: string;
  html: string;
  text: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const listOf = (names?: string[]) =>
  !names?.length
    ? 'your purchase'
    : names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

interface Copy {
  subject: (p: EmailPayload) => string;
  heading: string;
  lead: (p: EmailPayload) => string;
  showItems?: boolean;
}

const COPY: Record<TemplateName, Copy> = {
  password_reset: {
    subject: () => 'Reset your Aureva Atelier password',
    heading: 'Reset your password',
    lead: () =>
      'We received a request to reset the password for your account. Use the button below to choose a new one. This link can be used once and expires in one hour. If you did not ask for this, you can safely ignore this email.',
  },
  admin_invitation: {
    subject: () => 'You have been invited to the Aureva Atelier admin',
    heading: 'Join the Aureva Atelier team',
    lead: (p) =>
      `${p.reason ?? 'You have been invited as an administrator.'} Open the link to choose your password and set up your authenticator app. The link works once and expires in 24 hours.`,
  },
  admin_password_reset: {
    subject: () => 'Reset your Aureva Atelier admin password',
    heading: 'Reset your admin password',
    lead: () =>
      'We received a request to reset your administrator password. The link works once and expires soon. Two-factor authentication is still required after the reset. If you did not ask for this, ignore this e-mail.',
  },
  admin_security_notice: {
    subject: () => 'Security change on your Aureva Atelier admin account',
    heading: 'Your admin security settings changed',
    lead: (p) =>
      `${p.reason ?? 'A security setting on your administrator account changed.'} If this was not you, contact the Super Admin immediately.`,
  },
  email_verification: {
    subject: () => 'Confirm your Aureva Atelier email address',
    heading: 'Confirm your email address',
    lead: () =>
      'Please confirm that this is your email address. Once confirmed, any orders you placed with this address without signing in will appear in your account. This link can be used once and expires in 24 hours. If you did not create an account, you can safely ignore this email.',
  },
  order_placed: {
    subject: (p) => `Thank you — order ${p.orderNumber} received`,
    heading: 'Your order is placed',
    lead: () =>
      'Thank you for choosing Aureva Atelier. We have received your order and will begin preparing it shortly.',
    showItems: true,
  },
  order_confirmed: {
    subject: (p) => `Order ${p.orderNumber} confirmed`,
    heading: 'Your order is confirmed',
    lead: () => 'Your order has been confirmed and is queued for preparation.',
    showItems: true,
  },
  order_processing: {
    subject: (p) => `Order ${p.orderNumber} is being prepared`,
    heading: 'We are preparing your order',
    lead: () => 'Our artisans are carefully preparing your order for dispatch.',
  },
  order_shipped: {
    subject: (p) => `Order ${p.orderNumber} has shipped`,
    heading: 'Your order is on its way',
    lead: (p) =>
      [
        'Your order has been handed to our delivery partner.',
        p.carrier ? `Carrier: ${p.carrier}.` : '',
        p.trackingNumber ? `Tracking number: ${p.trackingNumber}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
  },
  order_delivered: {
    subject: (p) => `Order ${p.orderNumber} delivered`,
    heading: 'Your order has been delivered',
    lead: () =>
      'We hope you love it. If anything is not right, you can request a return from your account.',
  },
  order_cancelled: {
    subject: (p) => `Order ${p.orderNumber} cancelled`,
    heading: 'Your order has been cancelled',
    lead: (p) => `Your order has been cancelled.${p.reason ? ` Reason: ${p.reason}` : ''}`,
  },
  return_requested: {
    subject: (p) => `Return requested for order ${p.orderNumber}`,
    heading: 'We have your return request',
    lead: () => 'Our team will review your request and get back to you soon.',
  },
  refund_initiated: {
    subject: (p) => `Refund initiated for order ${p.orderNumber}`,
    heading: 'Your refund has been initiated',
    lead: (p) =>
      `We have started a refund${p.refundAmount !== undefined ? ` of ${inr(p.refundAmount)}` : ''}. We will email you again once it is confirmed.`,
  },
  review_invitation: {
    subject: () => 'How are you finding your Aureva Atelier piece?',
    heading: 'Share your thoughts',
    lead: (p) =>
      `We hope you are enjoying ${listOf(p.productNames)}. If you have a moment, a short review helps other customers choose well - you can add photographs too. You can turn these emails off from My Reviews.`,
  },
  review_submitted: {
    subject: () => 'Your review is published',
    heading: 'Thank you for your review',
    lead: (p) =>
      `Your review of ${listOf(p.productNames)} has been published on our site. You can edit it at any time from My Reviews.`,
  },
  review_published: {
    subject: () => 'Your review is live',
    heading: 'Your review is published',
    lead: (p) =>
      `Your review of ${listOf(p.productNames)} is now visible on our site. Thank you for sharing it.`,
  },
  review_rejected: {
    subject: () => 'About your review',
    heading: 'We could not publish your review',
    lead: (p) =>
      `We were unable to publish your review of ${listOf(p.productNames)}.${p.reason ? ` Reason: ${p.reason}` : ''} You are welcome to edit and resubmit it from My Reviews.`,
  },
  review_response: {
    subject: () => 'Aureva Atelier replied to your review',
    heading: 'We replied to your review',
    lead: (p) =>
      `Thank you for reviewing ${listOf(p.productNames)}. Our reply: "${p.response ?? ''}"`,
  },
  refund_completed: {
    subject: (p) => `Refund completed for order ${p.orderNumber}`,
    heading: 'Your refund is complete',
    lead: (p) =>
      `Your refund${p.refundAmount !== undefined ? ` of ${inr(p.refundAmount)}` : ''} has been confirmed. It may take a few working days to appear in your account.`,
  },
};

export function renderEmail(template: TemplateName, p: EmailPayload): Rendered {
  const c = COPY[template];
  const rows =
    c.showItems && p.items?.length
      ? p.items
          .map(
            (i) =>
              `<tr><td style="padding:12px 0;border-bottom:1px solid #e6dccd;font-size:14px;color:#3b2f2a">${esc(i.name)}<br><span style="color:#8a7a6c;font-size:12px">${esc(i.detail)} · Qty ${i.quantity}</span></td><td align="right" style="padding:12px 0;border-bottom:1px solid #e6dccd;font-size:14px;color:#3b2f2a">${inr(i.lineTotal)}</td></tr>`,
          )
          .join('')
      : '';
  const totalRow =
    rows && p.grandTotal !== undefined
      ? `<tr><td style="padding:14px 0;font-size:14px;color:#3b2f2a"><strong>Total${p.paymentMethod ? ` (${esc(p.paymentMethod)})` : ''}</strong></td><td align="right" style="padding:14px 0;font-size:14px;color:#3b2f2a"><strong>${inr(p.grandTotal)}</strong></td></tr>`
      : '';
  const items = rows
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e6dccd;margin-top:20px">${rows}${totalRow}</table>`
    : '';
  const greeting = p.customerName ? `Dear ${esc(p.customerName)},` : 'Hello,';
  const link =
    p.ctaUrl ?? (p.trackingUrl && template === 'order_shipped' ? p.trackingUrl : p.orderUrl);
  const cta =
    p.ctaLabel ??
    (template === 'password_reset' || template === 'admin_password_reset'
      ? 'Reset your password'
      : template === 'admin_invitation'
        ? 'Accept invitation'
        : template === 'admin_security_notice'
          ? 'Open admin'
      : template === 'email_verification'
        ? 'Confirm email address'
        : 'View your order');
  const html = `<!doctype html><html><body style="margin:0;background:#f6eee3;font-family:Georgia,'Times New Roman',serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fbf8f3;border:1px solid #e6dccd">
<tr><td align="center" style="padding:28px 24px 8px;letter-spacing:.28em;text-transform:uppercase;font-size:13px;color:#3b2f2a">Aureva Atelier</td></tr>
<tr><td style="padding:8px 36px 32px;color:#3b2f2a">
<h1 style="font-weight:normal;font-size:24px;margin:16px 0 12px">${esc(c.heading)}</h1>
<p style="font-size:14px;line-height:1.7;margin:0 0 8px">${greeting}</p>
<p style="font-size:14px;line-height:1.7;margin:0">${esc(c.lead(p))}</p>
${p.orderNumber ? `<p style="font-size:12px;color:#8a7a6c;margin:18px 0 0;letter-spacing:.08em">ORDER ${esc(p.orderNumber)}</p>` : ''}
${items}
<p style="margin:28px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#3b2f2a;color:#fbf8f3;text-decoration:none;padding:12px 26px;font-size:12px;letter-spacing:.18em;text-transform:uppercase">${esc(cta)}</a></p>
</td></tr>
<tr><td align="center" style="padding:18px;border-top:1px solid #e6dccd;font-size:11px;color:#8a7a6c">Handcrafted Chikankari · Aureva Atelier</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    c.heading,
    '',
    p.customerName ? `Dear ${p.customerName},` : 'Hello,',
    c.lead(p),
    ...(p.orderNumber ? [`Order ${p.orderNumber}`] : []),
    ...(c.showItems && p.items
      ? p.items.map((i) => `- ${i.name} (${i.detail}) x${i.quantity}  ${inr(i.lineTotal)}`)
      : []),
    ...(c.showItems && p.grandTotal !== undefined ? [`Total: ${inr(p.grandTotal)}`] : []),
    '',
    `${cta}: ${link}`,
    '',
    'Aureva Atelier',
  ].join('\n');
  return { subject: c.subject(p), html, text };
}
