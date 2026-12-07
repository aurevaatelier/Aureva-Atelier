import {
  ADMIN_CANCELLABLE,
  CUSTOMER_CANCELLABLE,
  ORDER_TRANSITIONS,
  OrderStatus,
  canTransition,
} from '@aureva/shared';
import { renderEmail } from '../src/notifications/templates';

describe('order state machine', () => {
  const all = Object.values(OrderStatus);

  it('defines a rule for every status', () => {
    expect(Object.keys(ORDER_TRANSITIONS).sort()).toEqual([...all].sort());
  });

  it('only ever points at real statuses', () => {
    for (const targets of Object.values(ORDER_TRANSITIONS)) {
      for (const t of targets) expect(all).toContain(t);
    }
  });

  it.each([
    ['PENDING', 'CONFIRMED'],
    ['CONFIRMED', 'PROCESSING'],
    ['PROCESSING', 'PACKED'],
    ['PACKED', 'SHIPPED'],
    ['SHIPPED', 'OUT_FOR_DELIVERY'],
    ['OUT_FOR_DELIVERY', 'DELIVERED'],
    ['DELIVERED', 'RETURN_REQUESTED'],
    ['RETURN_REQUESTED', 'RETURN_APPROVED'],
    ['RETURN_REQUESTED', 'RETURN_REJECTED'],
    ['RETURN_APPROVED', 'RETURNED'],
    ['CONFIRMED', 'CANCELLED'],
  ] as const)('allows %s -> %s', (a, b) => expect(canTransition(a, b)).toBe(true));

  it.each([
    ['CONFIRMED', 'DELIVERED'],
    ['PACKED', 'DELIVERED'],
    ['SHIPPED', 'CANCELLED'],
    ['DELIVERED', 'CANCELLED'],
    ['DELIVERED', 'PROCESSING'],
    ['CANCELLED', 'CONFIRMED'],
    ['RETURNED', 'DELIVERED'],
    ['RETURN_REJECTED', 'RETURNED'],
    ['DELIVERED', 'RETURNED'],
  ] as const)('forbids %s -> %s', (a, b) => expect(canTransition(a, b)).toBe(false));

  it('terminal statuses have no exits', () => {
    for (const s of ['CANCELLED', 'RETURNED', 'RETURN_REJECTED'] as const) {
      expect(ORDER_TRANSITIONS[s]).toHaveLength(0);
    }
  });

  it('cancellation windows are consistent with the transition table', () => {
    for (const s of [...CUSTOMER_CANCELLABLE, ...ADMIN_CANCELLABLE]) {
      expect(canTransition(s, 'CANCELLED')).toBe(true);
    }
    // customers get a strictly smaller window than admins
    for (const s of CUSTOMER_CANCELLABLE) expect(ADMIN_CANCELLABLE).toContain(s);
    expect(CUSTOMER_CANCELLABLE).not.toContain('PACKED');
    expect(ADMIN_CANCELLABLE).not.toContain('SHIPPED');
  });
});

describe('e-mail templates', () => {
  const base = {
    orderNumber: 'AA-2026-000123',
    customerName: 'Asha <b>Verma</b>',
    orderUrl: 'https://shop.example.com/account/orders',
    items: [{ name: 'Nysa', detail: 'Rich Wine Maroon · M', quantity: 1, lineTotal: 249900 }],
    grandTotal: 249900,
  };
  const names = [
    'order_placed', 'order_confirmed', 'order_processing', 'order_shipped', 'order_delivered',
    'order_cancelled', 'return_requested', 'refund_initiated', 'refund_completed',
    'order_out_for_delivery', 'return_approved', 'return_rejected', 'order_returned',
  ] as const;

  it.each(names)('renders %s with branding, the order number and a link', (t) => {
    const m = renderEmail(t, base);
    expect(m.subject).toContain('AA-2026-000123');
    expect(m.html).toContain('Aureva Atelier');
    expect(m.html).toContain(base.orderUrl);
    expect(m.text).toContain('AA-2026-000123');
  });

  it('escapes customer-supplied text in HTML', () => {
    const m = renderEmail('order_placed', base);
    expect(m.html).not.toContain('<b>Verma</b>');
    expect(m.html).toContain('&lt;b&gt;Verma&lt;/b&gt;');
  });

  it('formats money in rupees and shows items on order mails', () => {
    const m = renderEmail('order_placed', base);
    expect(m.html).toContain('₹2,499');
    expect(m.html).toContain('Rich Wine Maroon');
  });

  it('includes carrier and tracking on the shipped mail, and the refund amount on refund mails', () => {
    const s = renderEmail('order_shipped', { ...base, carrier: 'BlueDart', trackingNumber: 'BD1', trackingUrl: 'https://t.example.com/BD1' });
    expect(s.text).toContain('BlueDart');
    expect(s.html).toContain('https://t.example.com/BD1');
    expect(renderEmail('refund_initiated', { ...base, refundAmount: 100000 }).text).toContain('₹1,000');
  });

  it('includes the cancellation reason', () => {
    expect(renderEmail('order_cancelled', { ...base, reason: 'Out of stock' }).text).toContain('Out of stock');
  });
});
