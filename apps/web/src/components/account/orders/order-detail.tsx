'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { cancelOrderSchema, returnRequestSchema } from '@aureva/shared';
import type { AccountReviews, OrderDetailView } from '@aureva/shared';
import { ReviewForm, type ReviewTarget } from '@/components/reviews/review-form';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { formatPrice } from '@/lib/cn';
import { ApiRequestError, clientFetch, errorMessage } from '@/lib/client-api';
import {
  Callout,
  PAYMENT_LABEL,
  PageShell,
  RequireSignIn,
  StatusBadge,
  dateOnly,
  dateTime,
  statusLabel,
} from './order-ui';

/** Loads one order of the signed-in customer. A 404 covers "missing" and "not yours". */
export function useOrder(orderId: string) {
  const [order, setOrder] = useState<OrderDetailView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  const load = useCallback(async () => {
    try {
      setOrder(await clientFetch<OrderDetailView>(`/orders/${encodeURIComponent(orderId)}`));
      setState('ready');
    } catch (e) {
      setState(e instanceof ApiRequestError && e.status === 404 ? 'missing' : 'error');
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  return { order, setOrder, state, reload: load };
}

export function OrderStateGate({
  state,
  onRetry,
  children,
}: {
  state: 'loading' | 'ready' | 'missing' | 'error';
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (state === 'loading') {
    return (
      <div className="space-y-4" role="status" aria-label="Loading order">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (state === 'missing') {
    return (
      <div className="border-cocoa-100 border px-6 py-14 text-center">
        <p className="font-display text-2xl">We couldn’t find that order</p>
        <Link href="/account/orders" className="mt-6 inline-block">
          <Button variant="secondary">Back to my orders</Button>
        </Link>
      </div>
    );
  }
  if (state === 'error') {
    return (
      <div className="space-y-4">
        <Callout tone="error">We could not load this order. Please try again.</Callout>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  return <>{children}</>;
}

export function OrderDetail({ orderId }: { orderId: string }) {
  return (
    <RequireSignIn>
      <Detail orderId={orderId} />
    </RequireSignIn>
  );
}

function Detail({ orderId }: { orderId: string }) {
  const { order, setOrder, state, reload } = useOrder(orderId);
  const [dialog, setDialog] = useState<'cancel' | 'return' | null>(null);

  return (
    <PageShell
      eyebrow="Order"
      title={order?.orderNumber ?? 'Order'}
      back={{ href: '/account/orders', label: 'My orders' }}
    >
      <OrderStateGate state={state} onRetry={() => void reload()}>
        {order && (
          <div className="space-y-10">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <StatusBadge status={order.status} />
              <span className="text-cocoa-400 text-sm">Placed {dateTime(order.placedAt)}</span>
              <span className="text-cocoa-400 text-sm">
                {PAYMENT_LABEL[order.paymentStatus] ?? order.paymentStatus}
                {order.payment?.method === 'COD' && ' · Cash on delivery'}
              </span>
              <Link
                href={`/account/orders/${order.id}/track`}
                className="text-cocoa-600 ml-auto text-sm underline underline-offset-4"
              >
                Track order
              </Link>
            </div>

            {order.status === 'CANCELLED' && (
              <Callout>
                This order was cancelled{order.cancelReason ? `: “${order.cancelReason}”` : '.'}
              </Callout>
            )}

            <section aria-labelledby="items-h">
              <h2 id="items-h" className="border-cocoa-100 border-b pb-3 text-2xl">
                Items
              </h2>
              <ul className="divide-cocoa-100 divide-y">
                {order.items.map((i, idx) => (
                  <li key={`${i.productId ?? 'item'}-${idx}`} className="flex gap-5 py-5">
                    <div className="bg-ivory-300 relative h-28 w-[84px] shrink-0 overflow-hidden">
                      {i.imageUrl && (
                        <Image
                          src={i.imageUrl}
                          alt={i.title}
                          fill
                          sizes="84px"
                          className="object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="text-cocoa-600 font-medium">{i.title}</p>
                      <p className="text-cocoa-300 mt-1 text-xs">
                        {[i.colorName, i.size && `Size ${i.size}`].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-cocoa-300 mt-1 text-xs">
                        {formatPrice(i.unitPrice)} × {i.quantity}
                      </p>
                    </div>
                    <div className="flex flex-col items-end justify-between gap-2">
                      <p className="text-cocoa-600 text-sm">{formatPrice(i.lineTotal)}</p>
                      {order.deliveredAt && order.status !== 'CANCELLED' && i.productId && (
                        <ItemReviewAction
                          productId={i.productId}
                          target={{
                            productId: i.productId,
                            productName: i.title,
                            imageUrl: i.imageUrl,
                            color: i.colorName,
                            size: i.size,
                          }}
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <dl className="border-cocoa-100 mt-2 space-y-2 border-t pt-4 text-sm">
                <Row label="Subtotal" value={formatPrice(order.subtotal)} />
                {order.discountTotal > 0 && (
                  <Row
                    label={`Discount${order.couponCode ? ` (${order.couponCode})` : ''}`}
                    value={`− ${formatPrice(order.discountTotal)}`}
                  />
                )}
                <Row
                  label={`Shipping${order.shippingMethod ? ` · ${order.shippingMethod}` : ''}`}
                  value={order.shippingTotal === 0 ? 'Free' : formatPrice(order.shippingTotal)}
                />
                {order.taxTotal > 0 && <Row label="Tax" value={formatPrice(order.taxTotal)} />}
                <div className="border-cocoa-100 flex justify-between border-t pt-3 text-base">
                  <dt className="text-cocoa-600 font-medium">Total</dt>
                  <dd className="text-cocoa-600 font-medium">{formatPrice(order.grandTotal)}</dd>
                </div>
              </dl>
            </section>

            <div className="grid gap-10 sm:grid-cols-2">
              <section aria-labelledby="addr-h">
                <h2 id="addr-h" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                  Delivery address
                </h2>
                <p className="text-cocoa-500 mt-3 text-sm leading-relaxed">
                  {order.address.fullName}
                  <br />
                  {order.address.houseNumber}, {order.address.street}
                  {order.address.landmark && <> ({order.address.landmark})</>}
                  <br />
                  {order.address.city}, {order.address.state} {order.address.pincode}
                  <br />
                  India · {order.address.phone}
                </p>
              </section>
              <section aria-labelledby="hist-h">
                <h2 id="hist-h" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                  Order history
                </h2>
                <ol className="mt-3 space-y-2 text-sm">
                  {[...order.timeline].reverse().map((t, i) => (
                    <li key={`${t.at}-${i}`} className="flex justify-between gap-4">
                      <span className="text-cocoa-600">{statusLabel(t.status)}</span>
                      <span className="text-cocoa-300 text-xs">{dateTime(t.at)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            </div>

            {order.returnRequest && (
              <section aria-labelledby="ret-h">
                <h2 id="ret-h" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                  Return
                </h2>
                <div className="border-cocoa-100 mt-3 border p-5 text-sm">
                  <p className="text-cocoa-600">
                    {statusLabel(`RETURN_${order.returnRequest.status}`).replace('Return ', '')} ·
                    requested {dateOnly(order.returnRequest.requestedAt)}
                  </p>
                  <p className="text-cocoa-400 mt-2">Reason: {order.returnRequest.reason}</p>
                  {order.returnRequest.adminNote && (
                    <p className="text-cocoa-400 mt-1">
                      Note from us: {order.returnRequest.adminNote}
                    </p>
                  )}
                </div>
              </section>
            )}

            {order.refunds.length > 0 && (
              <section aria-labelledby="ref-h">
                <h2 id="ref-h" className="tracking-luxe text-cocoa-300 text-[11px] uppercase">
                  Refund
                </h2>
                {order.refunds.map((r) => (
                  <p key={r.id} className="border-cocoa-100 mt-3 border p-5 text-sm">
                    {formatPrice(r.amount)} ·{' '}
                    {r.status === 'COMPLETED'
                      ? `Refunded on ${dateOnly(r.completedAt ?? r.createdAt)}`
                      : r.status === 'FAILED'
                        ? 'Refund failed — we will contact you'
                        : 'Refund in progress. We will email you once it is confirmed.'}
                  </p>
                ))}
              </section>
            )}

            {(order.canCancel || order.canReturn) && (
              <div className="border-cocoa-100 flex flex-wrap items-center gap-4 border-t pt-8">
                {order.canCancel && (
                  <Button variant="secondary" onClick={() => setDialog('cancel')}>
                    Cancel order
                  </Button>
                )}
                {order.canReturn && (
                  <>
                    <Button variant="secondary" onClick={() => setDialog('return')}>
                      Request a return
                    </Button>
                    {order.returnWindowEndsAt && (
                      <span className="text-cocoa-300 text-xs">
                        Returns accepted until {dateOnly(order.returnWindowEndsAt)}
                      </span>
                    )}
                  </>
                )}
              </div>
            )}

            <ReasonDialog
              kind="cancel"
              open={dialog === 'cancel'}
              onClose={() => setDialog(null)}
              orderId={order.id}
              onDone={(o) => {
                setOrder(o);
                setDialog(null);
              }}
            />
            <ReasonDialog
              kind="return"
              open={dialog === 'return'}
              onClose={() => setDialog(null)}
              orderId={order.id}
              onDone={(o) => {
                setOrder(o);
                setDialog(null);
              }}
            />
          </div>
        )}
      </OrderStateGate>
    </PageShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-cocoa-400 flex justify-between">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

const COPY = {
  cancel: {
    title: 'Cancel this order?',
    intro:
      'Your items go back into stock and any coupon is returned to you. This cannot be undone.',
    label: 'Why are you cancelling?',
    submit: 'Cancel order',
    success: 'Order cancelled',
    path: 'cancel',
    schema: cancelOrderSchema,
  },
  return: {
    title: 'Request a return',
    intro: 'Tell us what went wrong. Our team will review your request and email you the outcome.',
    label: 'Reason for return',
    submit: 'Send request',
    success: 'Return requested',
    path: 'return',
    schema: returnRequestSchema,
  },
} as const;

function ReasonDialog({
  kind,
  open,
  onClose,
  orderId,
  onDone,
}: {
  kind: 'cancel' | 'return';
  open: boolean;
  onClose: () => void;
  orderId: string;
  onDone: (o: OrderDetailView) => void;
}) {
  const c = COPY[kind];
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = kind === 'return' ? { reason, details: details || undefined } : { reason };
    const parsed = c.schema.safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Please tell us why');
    setError(undefined);
    setLoading(true);
    try {
      const o = await clientFetch<OrderDetailView>(`/orders/${orderId}/${c.path}`, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      toast.success(c.success);
      setReason('');
      setDetails('');
      onDone(o);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={c.title}>
      <form onSubmit={submit} className="space-y-5">
        <p className="text-cocoa-400">{c.intro}</p>
        <div>
          <label
            htmlFor={`${kind}-reason`}
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            {c.label}
          </label>
          <textarea
            id={`${kind}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            aria-invalid={!!error}
            className="border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
          />
        </div>
        {kind === 'return' && (
          <div>
            <label
              htmlFor="return-details"
              className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
            >
              More details (optional)
            </label>
            <textarea
              id="return-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              maxLength={1000}
              className="border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-danger text-xs">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Keep order
          </Button>
          <Button type="submit" loading={loading}>
            {c.submit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// One request per page for every delivered line (eligibility is re-checked by the API on submit).
let accountReviews: Promise<AccountReviews> | null = null;

/** "Write a review" for a delivered item, or "Reviewed" once done. */
function ItemReviewAction({ productId, target }: { productId: string; target: ReviewTarget }) {
  const [state, setState] = useState<'loading' | 'write' | 'done' | 'none'>('loading');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    accountReviews ??= clientFetch<AccountReviews>('/account/reviews');
    accountReviews
      .then((a) => {
        const e = a.eligible.find((x) => x.productId === productId);
        setState(!e ? 'none' : e.reviewId ? 'done' : 'write');
      })
      .catch(() => setState('none'))
      .finally(() => {
        // fresh data next time the page is opened
        setTimeout(() => (accountReviews = null), 0);
      });
  }, [productId]);
  if (state === 'done')
    return (
      <Link
        href="/account/reviews"
        className="text-cocoa-400 hover:text-cocoa-700 text-xs underline underline-offset-2"
      >
        Reviewed
      </Link>
    );
  if (state !== 'write') return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Write a review
      </Button>
      <ReviewForm
        open={open}
        onClose={() => setOpen(false)}
        target={target}
        onSaved={() => setState('done')}
      />
    </>
  );
}
