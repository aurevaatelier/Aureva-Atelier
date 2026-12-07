'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { OrderSummaryView, Paginated } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPrice } from '@/lib/cn';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { LINKED_NOTICE, syncGuestOrders } from '@/lib/guest-orders';
import {
  Callout,
  PAYMENT_LABEL,
  PageShell,
  RequireSignIn,
  StatusBadge,
  dateOnly,
} from './order-ui';

const PAGE_SIZE = 10;

export function OrdersList() {
  return (
    <RequireSignIn>
      <List />
    </RequireSignIn>
  );
}

function List() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<OrderSummaryView> | null>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  /** guest orders were just added to the account: say so, once */
  const [linked, setLinked] = useState(0);
  const [synced, setSynced] = useState(false);

  // Before the first load, pick up guest orders placed with the verified address (e.g. on
  // another device). The server decides from the session; failures never block the list.
  useEffect(() => {
    let live = true;
    void syncGuestOrders().then((n) => {
      if (!live) return;
      setLinked(n);
      setSynced(true);
    });
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async (p: number) => {
    setLoading(true);
    setError(undefined);
    try {
      setData(
        await clientFetch<Paginated<OrderSummaryView>>(`/orders?page=${p}&pageSize=${PAGE_SIZE}`),
      );
    } catch (e) {
      setError(errorMessage(e, 'We could not load your orders.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (synced) void load(page);
  }, [load, page, synced]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <PageShell eyebrow="My account" title="My orders" back={{ href: '/account', label: 'Account' }}>
      {linked > 0 && (
        <div className="mb-6" role="status" data-testid="linked-notice">
          <Callout>{LINKED_NOTICE}</Callout>
        </div>
      )}
      {error && (
        <div className="space-y-4">
          <Callout tone="error">{error}</Callout>
          <Button variant="secondary" size="sm" onClick={() => void load(page)}>
            Try again
          </Button>
        </div>
      )}

      {!error && loading && !data && (
        <div className="space-y-4" role="status" aria-label="Loading orders">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      )}

      {data && data.items.length === 0 && (
        <div className="border-cocoa-100 border px-6 py-14 text-center">
          <p className="font-display text-2xl">No orders yet</p>
          <p className="text-cocoa-400 mt-2 text-sm">
            When you place an order it will appear here.
          </p>
          <Link href="/shop" className="mt-6 inline-block">
            <Button>Start shopping</Button>
          </Link>
        </div>
      )}

      {data && data.items.length > 0 && (
        <ul className={loading ? 'opacity-60 transition-opacity' : undefined}>
          {data.items.map((o) => (
            <li key={o.id} className="border-cocoa-100 border-b first:border-t">
              <Link
                href={`/account/orders/${o.id}`}
                className="hover:bg-ivory-100 flex items-center gap-5 px-2 py-5 transition-colors"
              >
                <div className="bg-ivory-300 relative h-24 w-[72px] shrink-0 overflow-hidden">
                  {o.firstItem?.imageUrl && (
                    <Image
                      src={o.firstItem.imageUrl}
                      alt=""
                      fill
                      sizes="72px"
                      className="object-cover"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-cocoa-600 truncate font-medium">{o.orderNumber}</p>
                  <p className="text-cocoa-300 mt-0.5 truncate text-xs">
                    {o.firstItem?.title}
                    {o.itemCount > 1 && ` + ${o.itemCount - 1} more`}
                  </p>
                  <p className="text-cocoa-300 mt-1 text-xs">
                    Placed {dateOnly(o.placedAt)} ·{' '}
                    {PAYMENT_LABEL[o.paymentStatus] ?? o.paymentStatus}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-cocoa-600 text-sm">{formatPrice(o.grandTotal)}</p>
                  <StatusBadge status={o.status} className="mt-2" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav aria-label="Pagination" className="mt-8 flex items-center justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={page <= 1 || loading}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-cocoa-300 text-xs">
            Page {page} of {pages}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={page >= pages || loading}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </PageShell>
  );
}
