import type { Prisma } from '@prisma/client';
import {
  CUSTOMER_CANCELLABLE,
  ORDER_STATUS_LABEL,
  type OrderDetailView,
  type OrderStatus,
  type OrderSummaryView,
} from '@aureva/shared';

export const orderDetailInclude = {
  items: { orderBy: { createdAt: 'asc' }, include: { variant: { select: { productId: true } } } },
  payments: { orderBy: { createdAt: 'desc' } },
  shippingAddress: true,
  shipments: { orderBy: { createdAt: 'desc' } },
  history: { orderBy: { createdAt: 'asc' } },
  returnRequests: { orderBy: { createdAt: 'desc' } },
  refunds: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

export type OrderFull = Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const paymentStatusOf = (o: Pick<OrderFull, 'payments'>): string =>
  o.payments[0]?.status ?? 'PENDING';

export function returnWindowEnds(
  o: { status: string; deliveredAt: Date | null },
  windowDays: number,
): Date | null {
  if (!o.deliveredAt) return null;
  return new Date(o.deliveredAt.getTime() + windowDays * 86_400_000);
}

export function toOrderDetail(o: OrderFull, windowDays: number, now = new Date()): OrderDetailView {
  const a = o.shippingAddress;
  const pay = o.payments[0];
  const ship = o.shipments[0];
  const ret = o.returnRequests[0];
  const windowEnd = returnWindowEnds(o, windowDays);
  const openReturn = o.returnRequests.some(
    (r) => r.status === 'REQUESTED' || r.status === 'APPROVED',
  );
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    placedAt: o.placedAt.toISOString(),
    email: o.email,
    phone: o.phone,
    address: {
      fullName: a.fullName,
      phone: a.phone,
      email: a.email,
      houseNumber: a.houseNumber,
      street: a.street,
      landmark: a.landmark,
      city: a.city,
      state: a.state,
      pincode: a.pincode,
      country: a.country,
    },
    shippingMethod: o.shippingMethodName,
    items: o.items.map((i) => ({
      title: i.productName,
      colorName: i.color,
      size: i.size,
      sku: i.sku,
      productId: i.variant?.productId ?? null,
      imageUrl: i.imageUrl,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
    subtotal: o.subtotal,
    discountTotal: o.discountTotal,
    couponCode: o.couponCode,
    shippingTotal: o.shippingTotal,
    taxTotal: o.taxTotal,
    grandTotal: o.grandTotal,
    payment: pay ? { method: pay.method, status: pay.status } : null,
    note: o.customerNote,
    paymentStatus: paymentStatusOf(o),
    cancelReason: o.cancelReason,
    deliveredAt: iso(o.deliveredAt),
    canCancel: CUSTOMER_CANCELLABLE.includes(o.status as OrderStatus),
    canReturn:
      o.status === 'DELIVERED' &&
      !openReturn &&
      windowEnd !== null &&
      windowEnd.getTime() >= now.getTime(),
    returnWindowEndsAt: iso(windowEnd),
    timeline: o.history.map((h) => ({
      status: h.toStatus,
      at: h.createdAt.toISOString(),
      reason: h.reason,
      by: h.actorType as 'CUSTOMER' | 'ADMIN' | 'SYSTEM',
    })),
    shipment: ship
      ? {
          carrier: ship.carrier,
          trackingNumber: ship.trackingNumber,
          trackingUrl: ship.trackingUrl,
          status: ship.status,
          shippedAt: iso(ship.shippedAt),
          deliveredAt: iso(ship.deliveredAt),
        }
      : null,
    returnRequest: ret
      ? {
          id: ret.id,
          status: ret.status,
          reason: ret.reason,
          details: ret.details,
          adminNote: ret.adminNote,
          requestedAt: ret.createdAt.toISOString(),
          decidedAt: iso(ret.decidedAt),
        }
      : null,
    refunds: o.refunds.map((r) => ({
      id: r.id,
      amount: r.amount,
      status: r.status,
      reason: r.reason,
      completedAt: iso(r.completedAt),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export function toOrderSummary(
  o: Prisma.OrderGetPayload<{ include: { items: true; payments: true } }>,
): OrderSummaryView {
  const first = o.items[0];
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.payments[0]?.status ?? 'PENDING',
    placedAt: o.placedAt.toISOString(),
    grandTotal: o.grandTotal,
    itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
    firstItem: first ? { title: first.productName, imageUrl: first.imageUrl } : null,
  };
}

export const statusLabel = (s: string) => ORDER_STATUS_LABEL[s as OrderStatus] ?? s;
