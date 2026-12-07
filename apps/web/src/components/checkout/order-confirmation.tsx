'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { OrderView } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPrice } from '@/lib/cn';
import { ApiRequestError, clientFetch } from '@/lib/client-api';

export function OrderConfirmation({ orderNumber, token }: { orderNumber: string; token?: string }) {
  const [order, setOrder] = useState<OrderView | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    clientFetch<OrderView>(
      `/orders/${encodeURIComponent(orderNumber)}${token ? `?token=${encodeURIComponent(token)}` : ''}`,
    )
      .then((o) => {
        if (cancelled) return;
        setOrder(o);
        setState('ready');
      })
      .catch((err) => {
        if (!cancelled)
          setState(err instanceof ApiRequestError && err.status === 404 ? 'missing' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [orderNumber, token]);

  if (state === 'loading') {
    return (
      <div className="container-luxe max-w-3xl py-16" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-8 h-64 w-full" />
      </div>
    );
  }
  if (state !== 'ready' || !order) {
    return (
      <div className="container-luxe py-24 text-center" role="alert">
        <h1 className="text-4xl">
          {state === 'missing' ? 'Order not found' : 'We couldn’t load this order'}
        </h1>
        <p className="text-cocoa-400 mx-auto mt-3 max-w-md">
          {state === 'missing'
            ? 'Check the link you were given, or sign in to the account that placed the order.'
            : 'Please try again in a moment.'}
        </p>
        <Link href="/" className="mt-8 inline-block">
          <Button>Back to home</Button>
        </Link>
      </div>
    );
  }

  const cod = order.payment?.method === 'COD';
  return (
    <div className="container-luxe max-w-3xl py-12 lg:py-16">
      <div className="text-center">
        <span
          aria-hidden
          className="border-champagne-400 text-champagne-500 mx-auto flex size-16 items-center justify-center rounded-full border text-3xl"
        >
          ✓
        </span>
        <p className="eyebrow mt-6">Order confirmed</p>
        <h1 className="mt-2 text-5xl">Thank you</h1>
        <p className="text-cocoa-400 mt-4">
          Your order number is{' '}
          <span className="text-cocoa-700 font-medium" data-testid="order-number">
            {order.orderNumber}
          </span>
          . Please keep it for reference
          {token ? ' and bookmark this page — it is your link to the order' : ''}.
        </p>
      </div>

      <section className="border-cocoa-100 bg-ivory-50 mt-10 border p-6 sm:p-8">
        <ul className="divide-cocoa-100 divide-y">
          {order.items.map((i, idx) => (
            <li key={`${i.productId ?? 'item'}-${idx}`} className="flex gap-4 py-4 first:pt-0">
              <div className="bg-ivory-300 relative h-24 w-[4.5rem] shrink-0 overflow-hidden">
                {i.imageUrl && (
                  <Image src={i.imageUrl} alt="" fill sizes="72px" className="object-cover" />
                )}
              </div>
              <div className="flex-1 text-sm">
                <p className="font-display text-cocoa-600 text-lg leading-tight">{i.title}</p>
                <p className="text-cocoa-400">
                  {i.colorName} · Size {i.size} · Qty {i.quantity}
                </p>
              </div>
              <p className="text-sm">{formatPrice(i.lineTotal)}</p>
            </li>
          ))}
        </ul>

        <dl className="border-cocoa-100 mt-6 space-y-2 border-t pt-6 text-sm">
          <Row label="Subtotal" value={formatPrice(order.subtotal)} />
          {order.discountTotal > 0 && (
            <Row
              label={`Discount (${order.couponCode})`}
              value={`− ${formatPrice(order.discountTotal)}`}
            />
          )}
          <Row
            label={order.shippingMethod ?? 'Shipping'}
            value={order.shippingTotal === 0 ? 'Free' : formatPrice(order.shippingTotal)}
          />
          <div className="border-cocoa-100 flex items-baseline justify-between border-t pt-4">
            <dt className="tracking-luxe text-cocoa-500 text-[11px] uppercase">
              {cod ? 'Total to pay on delivery' : 'Total'}
            </dt>
            <dd className="font-display text-cocoa-600 text-3xl">
              {formatPrice(order.grandTotal)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-6 grid gap-6 text-sm sm:grid-cols-2">
        <div className="border-cocoa-100 border p-6">
          <h2 className="tracking-luxe text-cocoa-300 text-[11px] uppercase">Shipping to</h2>
          <p className="text-cocoa-500 mt-3 leading-relaxed">
            {order.address.fullName}
            <br />
            {order.address.houseNumber}, {order.address.street}
            {order.address.landmark && <> ({order.address.landmark})</>}
            <br />
            {order.address.city}, {order.address.state} {order.address.pincode}
            <br />
            India · {order.address.phone}
          </p>
        </div>
        <div className="border-cocoa-100 border p-6">
          <h2 className="tracking-luxe text-cocoa-300 text-[11px] uppercase">Payment</h2>
          <p className="text-cocoa-500 mt-3 leading-relaxed">
            {cod ? 'Cash on delivery' : (order.payment?.method ?? '—')}
            <br />
            <span className="text-cocoa-300">Status: {order.payment?.status.toLowerCase()}</span>
          </p>
          <h2 className="tracking-luxe text-cocoa-300 mt-5 text-[11px] uppercase">Contact</h2>
          <p className="text-cocoa-500 mt-2">{order.email}</p>
        </div>
      </section>

      <div className="mt-10 text-center">
        <Link href="/shop">
          <Button size="lg">Continue shopping</Button>
        </Link>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between">
      <dt className="text-cocoa-400">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
