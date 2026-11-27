'use client';

import { cn } from '@/lib/cn';
import { PageShell, RequireSignIn, StatusBadge, dateTime, statusLabel } from './order-ui';
import { OrderStateGate, useOrder } from './order-detail';

/** The forward path of a delivered order. Cancelled/returned orders show their own ending. */
const STEPS = [
  'CONFIRMED',
  'PROCESSING',
  'PACKED',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export function OrderTrack({ orderId }: { orderId: string }) {
  return (
    <RequireSignIn>
      <Track orderId={orderId} />
    </RequireSignIn>
  );
}

function Track({ orderId }: { orderId: string }) {
  const { order, state, reload } = useOrder(orderId);

  const reached = new Map<string, string>();
  order?.timeline.forEach((t) => reached.set(t.status, t.at));
  const terminal =
    order &&
    ['CANCELLED', 'RETURN_REQUESTED', 'RETURN_APPROVED', 'RETURN_REJECTED', 'RETURNED'].includes(
      order.status,
    );
  const currentIdx = order ? STEPS.findIndex((s) => s === order.status) : -1;

  return (
    <PageShell
      eyebrow="Track order"
      title={order?.orderNumber ?? 'Order'}
      back={{
        href: order ? `/account/orders/${order.id}` : '/account/orders',
        label: 'Order details',
      }}
    >
      <OrderStateGate state={state} onRetry={() => void reload()}>
        {order && (
          <div className="space-y-10">
            <div className="flex flex-wrap items-center gap-4">
              <StatusBadge status={order.status} />
              <span className="text-cocoa-400 text-sm">
                Updated {dateTime(order.timeline.at(-1)?.at ?? order.placedAt)}
              </span>
            </div>

            <ol className="relative space-y-0" aria-label="Delivery progress">
              {STEPS.map((s, i) => {
                const at = reached.get(s);
                const done = !!at;
                const current = i === currentIdx;
                return (
                  <li key={s} className="relative flex gap-5 pb-8 last:pb-0">
                    {i < STEPS.length - 1 && (
                      <span
                        aria-hidden
                        className={cn(
                          'absolute left-[9px] top-5 h-full w-px',
                          done && reached.has(STEPS[i + 1]!) ? 'bg-champagne-400' : 'bg-cocoa-100',
                        )}
                      />
                    )}
                    <span
                      aria-hidden
                      className={cn(
                        'relative z-10 mt-0.5 size-5 shrink-0 rounded-full border-2',
                        done
                          ? 'border-champagne-400 bg-champagne-400'
                          : 'border-cocoa-100 bg-ivory-50',
                        current && !terminal && 'ring-champagne-200 ring-4',
                      )}
                    />
                    <div aria-current={current && !terminal ? 'step' : undefined}>
                      <p
                        className={cn(
                          'text-sm',
                          done ? 'text-cocoa-600 font-medium' : 'text-cocoa-300',
                        )}
                      >
                        {statusLabel(s)}
                      </p>
                      {at && <p className="text-cocoa-300 text-xs">{dateTime(at)}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>

            {terminal && (
              <div className="border-cocoa-100 space-y-2 border p-5 text-sm">
                {order.timeline
                  .filter(
                    (t) =>
                      !(STEPS as readonly string[]).includes(t.status) && t.status !== 'PENDING',
                  )
                  .map((t, i) => (
                    <p key={`${t.status}-${i}`} className="text-cocoa-500">
                      <strong className="text-cocoa-600 font-medium">
                        {statusLabel(t.status)}
                      </strong>{' '}
                      · {dateTime(t.at)}
                      {t.reason && <span className="text-cocoa-300"> — {t.reason}</span>}
                    </p>
                  ))}
              </div>
            )}

            {order.shipment && (
              <section aria-labelledby="ship-h" className="border-cocoa-100 border p-5">
                <h2 id="ship-h" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                  Shipment
                </h2>
                <dl className="mt-3 space-y-1.5 text-sm">
                  {order.shipment.carrier && <Info k="Carrier" v={order.shipment.carrier} />}
                  {order.shipment.trackingNumber && (
                    <Info k="Tracking number" v={order.shipment.trackingNumber} />
                  )}
                  {order.shipment.shippedAt && (
                    <Info k="Shipped" v={dateTime(order.shipment.shippedAt)} />
                  )}
                  {order.shipment.deliveredAt && (
                    <Info k="Delivered" v={dateTime(order.shipment.deliveredAt)} />
                  )}
                </dl>
                {order.shipment.trackingUrl && /^https?:\/\//.test(order.shipment.trackingUrl) && (
                  <a
                    href={order.shipment.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cocoa-600 mt-4 inline-block text-sm underline underline-offset-4"
                  >
                    Track with the carrier
                  </a>
                )}
              </section>
            )}
          </div>
        )}
      </OrderStateGate>
    </PageShell>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-6">
      <dt className="text-cocoa-300">{k}</dt>
      <dd className="text-cocoa-600">{v}</dd>
    </div>
  );
}
