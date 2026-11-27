'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ORDER_STATUS_LABEL } from '@aureva/shared';
import type { AdminOrderDetail } from '@aureva/shared';
import {
  PAYMENT_LABEL,
  StatusBadge,
  dateTime,
  statusLabel,
} from '@/components/account/orders/order-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { formatPrice } from '@/lib/cn';
import { AdminGate, apiMessage } from './admin-session';
import type { AdminCall } from './admin-session';

export function AdminOrderDetailPage({ orderId }: { orderId: string }) {
  return <AdminGate title="Order">{(call) => <Detail call={call} orderId={orderId} />}</AdminGate>;
}

const textarea =
  'border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none';
const label = 'tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase';

function Detail({ call, orderId }: { call: AdminCall; orderId: string }) {
  const toast = useToast();
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setOrder(await call<AdminOrderDetail>(`/admin/orders/${orderId}`));
      setState('ready');
    } catch {
      setState('error');
    }
  }, [call, orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs a mutation that returns the refreshed order; reports success or the server's reason. */
  async function act(key: string, path: string, init: RequestInit, ok: string) {
    setBusy(key);
    try {
      setOrder(await call<AdminOrderDetail>(path, init));
      toast.success(ok);
      return true;
    } catch (e) {
      toast.error('Could not update the order', apiMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (state === 'loading') {
    return (
      <section className="container-luxe py-12" role="status" aria-label="Loading order">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="mt-8 h-64 w-full" />
      </section>
    );
  }
  if (state === 'error' || !order) {
    return (
      <section className="container-luxe py-12">
        <p role="alert" className="text-danger text-sm">
          Could not load this order.{' '}
          <button className="underline" onClick={() => void load()}>
            Retry
          </button>
        </p>
        <Link href="/admin/orders" className="mt-4 inline-block underline">
          Back to orders
        </Link>
      </section>
    );
  }

  const nextSteps = order.allowedTransitions.filter(
    (s) => !['CANCELLED', 'RETURN_REQUESTED', 'RETURN_APPROVED', 'RETURN_REJECTED'].includes(s),
  );
  const canCancel = order.allowedTransitions.includes('CANCELLED');
  const openRefunds = order.refunds.filter(
    (r) => r.status === 'REQUESTED' || r.status === 'PROCESSING',
  );

  return (
    <section className="container-luxe py-12">
      <Link
        href="/admin/orders"
        className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 text-[11px] uppercase"
      >
        ← All orders
      </Link>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Order</p>
          <h1 className="mt-2 text-4xl">{order.orderNumber}</h1>
          <p className="text-cocoa-300 mt-1 text-xs">Placed {dateTime(order.placedAt)}</p>
        </div>
        <div className="flex items-center gap-4">
          <StatusBadge status={order.status} />
          <span className="text-cocoa-400 text-sm">
            {PAYMENT_LABEL[order.paymentStatus] ?? order.paymentStatus}
          </span>
        </div>
      </div>

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_380px]">
        <div className="space-y-12">
          <section aria-labelledby="a-items">
            <h2 id="a-items" className="border-cocoa-100 border-b pb-3 text-2xl">
              Items
            </h2>
            <ul className="divide-cocoa-100 divide-y text-sm">
              {order.items.map((i, idx) => {
                const inv = order.inventory[idx];
                return (
                  <li key={`${i.sku}-${idx}`} className="flex justify-between gap-4 py-4">
                    <div>
                      <p className="text-cocoa-600 font-medium">{i.title}</p>
                      <p className="text-cocoa-300 text-xs">
                        SKU {i.sku} ·{' '}
                        {[i.colorName, i.size && `Size ${i.size}`].filter(Boolean).join(' · ')} ·{' '}
                        {i.quantity} × {formatPrice(i.unitPrice)}
                      </p>
                      {inv?.reservation && (
                        <p className="text-cocoa-300 text-xs">
                          Stock: {inv.reservation.toLowerCase()}
                        </p>
                      )}
                    </div>
                    <p>{formatPrice(i.lineTotal)}</p>
                  </li>
                );
              })}
            </ul>
            <dl className="border-cocoa-100 mt-2 space-y-1.5 border-t pt-4 text-sm">
              <Line k="Subtotal" v={formatPrice(order.subtotal)} />
              {order.discountTotal > 0 && (
                <Line
                  k={`Discount${order.couponCode ? ` (${order.couponCode})` : ''}`}
                  v={`− ${formatPrice(order.discountTotal)}`}
                />
              )}
              <Line
                k="Shipping"
                v={order.shippingTotal === 0 ? 'Free' : formatPrice(order.shippingTotal)}
              />
              <Line k="Tax" v={formatPrice(order.taxTotal)} />
              <div className="border-cocoa-100 text-cocoa-600 flex justify-between border-t pt-3 text-base font-medium">
                <dt>Total</dt>
                <dd>{formatPrice(order.grandTotal)}</dd>
              </div>
            </dl>
          </section>

          <div className="grid gap-10 sm:grid-cols-2">
            <section aria-labelledby="a-cust">
              <h2 id="a-cust" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                Customer
              </h2>
              <p className="text-cocoa-500 mt-3 text-sm leading-relaxed">
                {order.address.fullName}
                <br />
                {order.email}
                <br />
                {order.phone}
                <br />
                <span className="text-cocoa-300 text-xs">
                  {order.userId ? 'Registered customer' : 'Guest checkout'}
                </span>
              </p>
            </section>
            <section aria-labelledby="a-addr">
              <h2 id="a-addr" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                Delivery
              </h2>
              <p className="text-cocoa-500 mt-3 text-sm leading-relaxed">
                {order.address.houseNumber}, {order.address.street}
                {order.address.landmark && <> ({order.address.landmark})</>}
                <br />
                {order.address.city}, {order.address.state} {order.address.pincode}
                <br />
                {order.shippingMethod ?? 'Standard delivery'}
                {order.shipment?.trackingNumber && (
                  <>
                    <br />
                    {order.shipment.carrier} · {order.shipment.trackingNumber}
                  </>
                )}
              </p>
              {order.note && (
                <p className="text-cocoa-400 mt-3 text-xs">Customer note: {order.note}</p>
              )}
            </section>
          </div>

          <section aria-labelledby="a-hist">
            <h2 id="a-hist" className="border-cocoa-100 border-b pb-3 text-2xl">
              History
            </h2>
            <ol className="mt-4 space-y-3 text-sm">
              {[...order.timeline].reverse().map((t, i) => (
                <li key={`${t.at}-${i}`} className="flex flex-wrap justify-between gap-2">
                  <span>
                    <span className="text-cocoa-600 font-medium">{statusLabel(t.status)}</span>
                    <span className="text-cocoa-300 text-xs"> · {t.by.toLowerCase()}</span>
                    {t.reason && <span className="text-cocoa-400"> — {t.reason}</span>}
                  </span>
                  <span className="text-cocoa-300 text-xs">{dateTime(t.at)}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="space-y-10">
          <section aria-labelledby="a-act" className="border-cocoa-100 border p-6">
            <h2 id="a-act" className="text-2xl">
              Manage
            </h2>

            {order.status === 'RETURN_REQUESTED' && order.returnRequest && (
              <ReturnDecision
                reason={order.returnRequest.reason}
                details={order.returnRequest.details}
                busy={busy === 'return'}
                onDecide={(decision, adminNote) =>
                  act(
                    'return',
                    `/admin/orders/${order.id}/return-decision`,
                    {
                      method: 'POST',
                      body: JSON.stringify({ decision, adminNote: adminNote || undefined }),
                    },
                    decision === 'APPROVE' ? 'Return approved' : 'Return rejected',
                  )
                }
              />
            )}

            {nextSteps.length > 0 && (
              <StatusForm
                steps={nextSteps}
                busy={busy === 'status'}
                onSubmit={(body) =>
                  act(
                    'status',
                    `/admin/orders/${order.id}/status`,
                    { method: 'PATCH', body: JSON.stringify(body) },
                    'Status updated',
                  )
                }
              />
            )}

            {canCancel && (
              <CancelForm
                busy={busy === 'cancel'}
                onSubmit={(reason) =>
                  act(
                    'cancel',
                    `/admin/orders/${order.id}/cancel`,
                    { method: 'POST', body: JSON.stringify({ reason }) },
                    'Order cancelled',
                  )
                }
              />
            )}

            {nextSteps.length === 0 && !canCancel && order.status !== 'RETURN_REQUESTED' && (
              <p className="text-cocoa-300 mt-4 text-sm">
                No further actions: this order is {statusLabel(order.status).toLowerCase()}.
              </p>
            )}
          </section>

          {order.refunds.length > 0 && (
            <section aria-labelledby="a-ref">
              <h2 id="a-ref" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                Refunds
              </h2>
              <ul className="mt-3 space-y-4 text-sm">
                {order.refunds.map((r) => (
                  <li key={r.id} className="border-cocoa-100 border p-4">
                    <p className="text-cocoa-600">
                      {formatPrice(r.amount)} · {r.status.toLowerCase()}
                    </p>
                    {r.reason && <p className="text-cocoa-300 text-xs">{r.reason}</p>}
                    {openRefunds.some((o) => o.id === r.id) && (
                      <RefundConfirm
                        busy={busy === `refund-${r.id}`}
                        onSubmit={(ref) =>
                          act(
                            `refund-${r.id}`,
                            `/admin/orders/${order.id}/refunds/${r.id}/confirm`,
                            { method: 'POST', body: JSON.stringify({ providerRefundId: ref }) },
                            'Refund recorded as completed',
                          )
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
              <p className="text-cocoa-300 mt-2 text-xs">
                A refund is only marked complete when you enter the payment provider’s confirmation
                reference.
              </p>
            </section>
          )}

          <Notes
            notes={order.notes}
            busy={busy === 'note'}
            onAdd={(body) =>
              act(
                'note',
                `/admin/orders/${order.id}/notes`,
                { method: 'POST', body: JSON.stringify({ body }) },
                'Note added',
              )
            }
          />
        </aside>
      </div>
    </section>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="text-cocoa-400 flex justify-between">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function StatusForm({
  steps,
  busy,
  onSubmit,
}: {
  steps: string[];
  busy: boolean;
  onSubmit: (b: Record<string, string | undefined>) => Promise<boolean>;
}) {
  const [status, setStatus] = useState(steps[0]!);
  const [carrier, setCarrier] = useState('');
  const [tracking, setTracking] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => setStatus(steps[0]!), [steps]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSubmit({
      status,
      ...(status === 'SHIPPED' && {
        carrier: carrier || undefined,
        trackingNumber: tracking || undefined,
        trackingUrl: url || undefined,
      }),
    });
  }
  return (
    <form onSubmit={submit} className="mt-6 space-y-4">
      <div>
        <label htmlFor="next-status" className={label}>
          Move to
        </label>
        <select
          id="next-status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 h-12 w-full border px-3 text-sm focus:outline-none"
        >
          {steps.map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABEL[s as keyof typeof ORDER_STATUS_LABEL] ?? s}
            </option>
          ))}
        </select>
      </div>
      {status === 'SHIPPED' && (
        <>
          <Input label="Carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} />
          <Input
            label="Tracking number"
            value={tracking}
            onChange={(e) => setTracking(e.target.value)}
          />
          <Input
            label="Tracking link"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </>
      )}
      <Button type="submit" loading={busy} className="w-full">
        Update status
      </Button>
    </form>
  );
}

function CancelForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (reason: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string>();
  if (!open) {
    return (
      <Button variant="secondary" className="mt-6 w-full" onClick={() => setOpen(true)}>
        Cancel order…
      </Button>
    );
  }
  return (
    <form
      className="border-cocoa-100 mt-6 space-y-3 border-t pt-6"
      onSubmit={async (e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return setErr('Give a reason (at least 3 characters)');
        setErr(undefined);
        if (await onSubmit(reason.trim())) setOpen(false);
      }}
    >
      <label htmlFor="cancel-reason" className={label}>
        Reason for cancelling
      </label>
      <textarea
        id="cancel-reason"
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className={textarea}
      />
      {err && (
        <p role="alert" className="text-danger text-xs">
          {err}
        </p>
      )}
      <p className="text-cocoa-300 text-xs">
        Stock is restored and the customer is e-mailed. A refund is opened if the order was paid.
      </p>
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>
          Confirm cancellation
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function ReturnDecision({
  reason,
  details,
  busy,
  onDecide,
}: {
  reason: string;
  details: string | null;
  busy: boolean;
  onDecide: (d: 'APPROVE' | 'REJECT', note: string) => Promise<boolean>;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="bg-champagne-100/50 mt-5 space-y-3 p-4 text-sm">
      <p className="text-cocoa-600 font-medium">Return requested</p>
      <p className="text-cocoa-500">“{reason}”</p>
      {details && <p className="text-cocoa-400 text-xs">{details}</p>}
      <label htmlFor="ret-note" className={label}>
        Note to customer (optional)
      </label>
      <textarea
        id="ret-note"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className={textarea}
      />
      <div className="flex gap-3">
        <Button size="sm" loading={busy} onClick={() => void onDecide('APPROVE', note)}>
          Approve
        </Button>
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          onClick={() => void onDecide('REJECT', note)}
        >
          Reject
        </Button>
      </div>
    </div>
  );
}

function RefundConfirm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (ref: string) => Promise<boolean>;
}) {
  const [ref, setRef] = useState('');
  return (
    <form
      className="mt-3 flex items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (ref.trim().length >= 3) await onSubmit(ref.trim());
      }}
    >
      <Input label="Provider refund ID" value={ref} onChange={(e) => setRef(e.target.value)} />
      <Button type="submit" size="sm" loading={busy} disabled={ref.trim().length < 3}>
        Confirm
      </Button>
    </form>
  );
}

function Notes({
  notes,
  busy,
  onAdd,
}: {
  notes: AdminOrderDetail['notes'];
  busy: boolean;
  onAdd: (body: string) => Promise<boolean>;
}) {
  const [body, setBody] = useState('');
  return (
    <section aria-labelledby="a-notes">
      <h2 id="a-notes" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
        Internal notes
      </h2>
      <form
        className="mt-3 space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (body.trim() && (await onAdd(body.trim()))) setBody('');
        }}
      >
        <label htmlFor="note-body" className="sr-only">
          Add a note
        </label>
        <textarea
          id="note-body"
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Visible to staff only"
          className={textarea}
          maxLength={2000}
        />
        <Button type="submit" size="sm" variant="secondary" loading={busy} disabled={!body.trim()}>
          Add note
        </Button>
      </form>
      <ul className="mt-5 space-y-4 text-sm">
        {notes.map((n) => (
          <li key={n.id} className="border-cocoa-100 border-l-2 pl-4">
            <p className="text-cocoa-500 whitespace-pre-wrap">{n.body}</p>
            <p className="text-cocoa-300 mt-1 text-xs">
              {n.by ?? 'Staff'} · {dateTime(n.createdAt)}
            </p>
          </li>
        ))}
        {notes.length === 0 && <li className="text-cocoa-300 text-xs">No notes yet.</li>}
      </ul>
    </section>
  );
}
