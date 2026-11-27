'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ORDER_STATUS_LABEL } from '@aureva/shared';
import type { AdminOrderRow, Paginated } from '@aureva/shared';
import { StatusBadge, PAYMENT_LABEL, dateTime } from '@/components/account/orders/order-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { formatPrice } from '@/lib/cn';
import { AdminGate, apiMessage, downloadWithAuth } from './admin-session';
import type { AdminCall } from './admin-session';

interface Filters {
  q: string;
  status: string;
  paymentStatus: string;
  from: string;
  to: string;
}
const EMPTY: Filters = { q: '', status: '', paymentStatus: '', from: '', to: '' };

const qs = (f: Filters, extra: Record<string, string | number> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra }))
    if (v !== '' && v !== undefined) p.set(k, String(v));
  return p.toString();
};

export function AdminOrdersPage() {
  return (
    <AdminGate title="Orders">{(call, token) => <Orders call={call} token={token} />}</AdminGate>
  );
}

const selectCls =
  'border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 h-12 w-full border px-3 text-sm focus:outline-none';

function Orders({ call, token }: { call: AdminCall; token: string }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<AdminOrderRow> | null>(null);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      setData(
        await call<Paginated<AdminOrderRow>>(
          `/admin/orders?${qs(applied, { page, pageSize: 20 })}`,
        ),
      );
    } catch (e) {
      setError(apiMessage(e, 'Could not load orders'));
    } finally {
      setLoading(false);
    }
  }, [call, applied, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const set = (k: keyof Filters, v: string) => setDraft((d) => ({ ...d, [k]: v }));

  async function exportCsv() {
    setExporting(true);
    try {
      await downloadWithAuth(`/admin/orders/export?${qs(applied)}`, token, 'aureva-orders.csv');
    } catch (e) {
      toast.error('Export failed', apiMessage(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="container-luxe py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Admin</p>
          <h1 className="mt-2 text-4xl">Orders</h1>
        </div>
        <div className="flex gap-3">
          <Link href="/admin">
            <Button variant="ghost" size="sm">
              ← Dashboard
            </Button>
          </Link>
          <Button variant="secondary" size="sm" loading={exporting} onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
      </div>

      <form
        className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied(draft);
        }}
        aria-label="Filter orders"
      >
        <div className="lg:col-span-2">
          <Input
            label="Search"
            name="q"
            placeholder="Order no., email or phone"
            value={draft.q}
            onChange={(e) => set('q', e.target.value)}
          />
        </div>
        <div>
          <label
            htmlFor="f-status"
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            Order status
          </label>
          <select
            id="f-status"
            className={selectCls}
            value={draft.status}
            onChange={(e) => set('status', e.target.value)}
          >
            <option value="">All</option>
            {Object.entries(ORDER_STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="f-pay"
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            Payment
          </label>
          <select
            id="f-pay"
            className={selectCls}
            value={draft.paymentStatus}
            onChange={(e) => set('paymentStatus', e.target.value)}
          >
            <option value="">All</option>
            {Object.entries(PAYMENT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Input
          label="From"
          name="from"
          type="date"
          value={draft.from}
          onChange={(e) => set('from', e.target.value)}
        />
        <Input
          label="To"
          name="to"
          type="date"
          value={draft.to}
          onChange={(e) => set('to', e.target.value)}
        />
        <div className="flex gap-3 sm:col-span-2 lg:col-span-6">
          <Button type="submit" size="sm">
            Apply filters
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(EMPTY);
              setApplied(EMPTY);
              setPage(1);
            }}
          >
            Clear
          </Button>
        </div>
      </form>

      {error && (
        <p role="alert" className="text-danger mt-8 text-sm">
          {error}{' '}
          <button className="underline" onClick={() => void load()}>
            Retry
          </button>
        </p>
      )}

      <div className="mt-8 overflow-x-auto">
        {loading && !data ? (
          <div className="space-y-3" role="status" aria-label="Loading orders">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : (
          <table
            className={`w-full min-w-[820px] text-left text-sm ${loading ? 'opacity-60' : ''}`}
          >
            <thead>
              <tr className="tracking-luxe text-cocoa-300 border-cocoa-100 border-b text-[10px] uppercase">
                <th className="py-3 pr-4 font-medium">Order</th>
                <th className="py-3 pr-4 font-medium">Placed</th>
                <th className="py-3 pr-4 font-medium">Customer</th>
                <th className="py-3 pr-4 font-medium">Status</th>
                <th className="py-3 pr-4 font-medium">Payment</th>
                <th className="py-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((o) => (
                <tr key={o.id} className="border-cocoa-100 hover:bg-ivory-100 border-b">
                  <td className="py-4 pr-4">
                    <Link
                      href={`/admin/orders/${o.id}`}
                      className="text-cocoa-600 font-medium underline underline-offset-4"
                    >
                      {o.orderNumber}
                    </Link>
                    {o.hasOpenReturn && (
                      <span className="bg-champagne-100 text-champagne-700 tracking-luxe ml-2 px-2 py-0.5 text-[9px] uppercase">
                        Return
                      </span>
                    )}
                  </td>
                  <td className="text-cocoa-400 py-4 pr-4">{dateTime(o.placedAt)}</td>
                  <td className="py-4 pr-4">
                    <p className="text-cocoa-600">{o.customerName}</p>
                    <p className="text-cocoa-300 text-xs">{o.email}</p>
                  </td>
                  <td className="py-4 pr-4">
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="text-cocoa-400 py-4 pr-4 text-xs">
                    {o.paymentStatus ? (PAYMENT_LABEL[o.paymentStatus] ?? o.paymentStatus) : '—'}
                    {o.paymentMethod && ` · ${o.paymentMethod}`}
                  </td>
                  <td className="text-cocoa-600 py-4 text-right">{formatPrice(o.grandTotal)}</td>
                </tr>
              ))}
              {data && data.items.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-cocoa-300 py-12 text-center">
                    No orders match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {data && data.total > 0 && (
        <div className="mt-6 flex items-center justify-between">
          <span className="text-cocoa-300 text-xs">{data.total} orders</span>
          <div className="flex items-center gap-4">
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
          </div>
        </div>
      )}
    </section>
  );
}
