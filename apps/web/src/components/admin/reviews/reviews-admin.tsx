'use client';

/* eslint-disable @next/next/no-img-element -- signed Cloudinary thumbnails at fixed sizes */
import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { REVIEW_REPORT_LABELS } from '@aureva/shared/dist/review-constants';
import type {
  AdminReviewDetail,
  AdminReviewList,
  ReviewModerationAction,
  ReviewStatus,
} from '@aureva/shared';
import { AdminGate, apiMessage, type AdminCall } from '@/components/admin/orders/admin-session';
import { Stars } from '@/components/reviews/stars';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Overlay } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { formatReviewDate } from '@/lib/reviews';

const STATUS_TONE: Record<ReviewStatus, string> = {
  PENDING: 'bg-champagne-100 text-cocoa-700',
  PUBLISHED: 'bg-cocoa-600 text-ivory-50',
  REJECTED: 'bg-danger/10 text-danger',
  HIDDEN: 'bg-ivory-300 text-cocoa-600',
};
const select = 'border-cocoa-100 bg-ivory-50 h-12 border px-3 text-sm';
const label = 'tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase';

export function ReviewsAdminPage() {
  return (
    <AdminGate title="Reviews">
      {(call, token) => <ReviewsAdmin call={call} token={token} />}
    </AdminGate>
  );
}

interface Filters {
  status: string;
  rating: string;
  product: string;
  reported: boolean;
  from: string;
  to: string;
}

function ReviewsAdmin({ call, token }: { call: AdminCall; token: string }) {
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>({
    status: 'PUBLISHED',
    rating: '',
    product: '',
    reported: false,
    from: '',
    to: '',
  });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminReviewList | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (filters.status) q.set('status', filters.status);
    if (filters.rating) q.set('rating', filters.rating);
    if (filters.product.trim()) q.set('product', filters.product.trim());
    if (filters.reported) q.set('reported', 'true');
    if (filters.from) q.set('from', filters.from);
    if (filters.to) q.set('to', filters.to);
    try {
      setData(await call<AdminReviewList>(`/admin/reviews?${q}`));
    } catch (e) {
      toast.error('Could not load reviews', apiMessage(e));
    }
  }, [call, filters, page, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const s = data?.stats;
  const cards: [string, number | string, Partial<Filters>][] = s
    ? [
        ['Total reviews', s.total, { status: '', reported: false }],
        ['Published', s.published, { status: 'PUBLISHED', reported: false }],
        ['Reported', s.reported, { status: '', reported: true }],
        ['Hidden', s.hidden, { status: 'HIDDEN', reported: false }],
        // Only reviews written before automatic publishing can be pending; shown while any remain.
        ...(s.pending
          ? ([['Legacy pending', s.pending, { status: 'PENDING', reported: false }]] as [
              string,
              number,
              Partial<Filters>,
            ][])
          : []),
        [
          'Average published rating',
          s.averagePublished?.toFixed(1) ?? '—',
          { status: 'PUBLISHED', reported: false },
        ],
      ]
    : [];

  return (
    <section className="container-luxe py-10">
      <Link
        href="/admin"
        className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 text-[11px] uppercase"
      >
        ← Dashboard
      </Link>
      <h1 className="mt-2 text-4xl">Reviews</h1>
      <p className="text-cocoa-400 mt-1 text-sm">
        Only verified purchases can be reviewed, and valid reviews are published immediately.
        Moderate after publication: hide spam or abuse (with a reason), remove inappropriate photos,
        investigate reports and reply. Never moderate on rating; customers&apos; words and ratings
        cannot be edited.
      </p>

      <ul
        className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
        data-testid="review-stats"
      >
        {cards.map(([name, value, f]) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => {
                setPage(1);
                setFilters((x) => ({ ...x, ...f }));
              }}
              className="border-cocoa-100 bg-ivory-50 hover:border-champagne-400 w-full border p-4 text-left transition-colors"
            >
              <span className="text-cocoa-400 block text-[11px] uppercase tracking-[0.14em]">
                {name}
              </span>
              <span className="font-display mt-1 block text-3xl">{value}</span>
            </button>
          </li>
        ))}
      </ul>

      <form
        className="mt-8 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          void load();
        }}
      >
        <label className="block">
          <span className={label}>Status</span>
          <select
            className={select}
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">All</option>
            <option value="PUBLISHED">Published</option>
            <option value="HIDDEN">Hidden</option>
            <option value="PENDING">Legacy pending</option>
            <option value="REJECTED">Rejected (legacy)</option>
          </select>
        </label>
        <label className="block">
          <span className={label}>Rating</span>
          <select
            className={select}
            value={filters.rating}
            onChange={(e) => setFilters({ ...filters, rating: e.target.value })}
          >
            <option value="">Any</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} star{n > 1 ? 's' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="w-56">
          <Input
            label="Product"
            placeholder="Name or slug"
            value={filters.product}
            onChange={(e) => setFilters({ ...filters, product: e.target.value })}
          />
        </div>
        <div className="w-40">
          <Input
            label="From"
            type="date"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </div>
        <div className="w-40">
          <Input
            label="To"
            type="date"
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          />
        </div>
        <label className="flex h-12 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={filters.reported}
            onChange={(e) => setFilters({ ...filters, reported: e.target.checked })}
          />
          Reported only
        </label>
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      </form>

      <div className="border-cocoa-100 mt-6 overflow-x-auto border">
        <table className="w-full min-w-[960px] text-left text-sm" data-testid="review-table">
          <thead className="bg-ivory-100 text-cocoa-400 text-[11px] uppercase tracking-[0.12em]">
            <tr>
              <th className="p-3 font-medium">Product</th>
              <th className="p-3 font-medium">Customer</th>
              <th className="p-3 font-medium">Rating</th>
              <th className="p-3 font-medium">Review</th>
              <th className="p-3 font-medium">Photos</th>
              <th className="p-3 font-medium">Submitted</th>
              <th className="p-3 font-medium">Status</th>
              <th className="p-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-cocoa-100 divide-y">
            {!data ? (
              <tr>
                <td colSpan={8} className="text-cocoa-300 p-6 text-center">
                  Loading…
                </td>
              </tr>
            ) : data.items.length === 0 ? (
              <tr>
                <td colSpan={8} className="text-cocoa-400 p-6 text-center">
                  No reviews match these filters.
                </td>
              </tr>
            ) : (
              data.items.map((r) => (
                <tr key={r.id} className="align-top" data-review={r.id}>
                  <td className="p-3">
                    <div className="flex items-center gap-3">
                      <div className="bg-ivory-300 relative h-14 w-10 shrink-0 overflow-hidden">
                        {r.product.imageUrl && (
                          <Image
                            src={r.product.imageUrl}
                            alt=""
                            fill
                            sizes="40px"
                            className="object-cover"
                          />
                        )}
                      </div>
                      <span className="max-w-[10rem]">{r.product.name}</span>
                    </div>
                  </td>
                  <td className="p-3">
                    {r.author}
                    {r.verifiedPurchase && (
                      <span className="text-champagne-700 block text-[10px] uppercase tracking-[0.12em]">
                        Verified
                      </span>
                    )}
                  </td>
                  <td className="p-3">
                    <Stars value={r.rating} />
                  </td>
                  <td className="max-w-xs p-3">
                    {r.title && <p className="font-medium">{r.title}</p>}
                    <p className="text-cocoa-400 line-clamp-2 text-xs">{r.bodyPreview}</p>
                  </td>
                  <td className="p-3">
                    <div className="flex gap-1">
                      {r.thumbs.map((t) => (
                        <img key={t} src={t} alt="" className="size-9 object-cover" />
                      ))}
                      {r.photoCount > r.thumbs.length && (
                        <span className="text-cocoa-400 self-center text-xs">
                          +{r.photoCount - r.thumbs.length}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="text-cocoa-400 whitespace-nowrap p-3 text-xs">
                    {formatReviewDate(r.submittedAt)}
                  </td>
                  <td className="p-3">
                    <span
                      className={cn(
                        'px-2 py-0.5 text-[10px] uppercase tracking-[0.12em]',
                        STATUS_TONE[r.status],
                      )}
                    >
                      {r.status.toLowerCase()}
                    </span>
                    {r.openReports > 0 && (
                      <span className="text-danger mt-1 block text-[10px] uppercase tracking-[0.12em]">
                        {r.openReports} report{r.openReports > 1 ? 's' : ''}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <Button size="sm" variant="secondary" onClick={() => setOpenId(r.id)}>
                      Review
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {data && data.total > data.pageSize && (
        <div className="mt-4 flex items-center justify-end gap-3 text-sm">
          <Button
            size="sm"
            variant="ghost"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="text-cocoa-400">
            Page {page} of {Math.ceil(data.total / data.pageSize)}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={page * data.pageSize >= data.total}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <ReviewPanel
        id={openId}
        call={call}
        token={token}
        onClose={() => setOpenId(null)}
        onChanged={() => void load()}
      />
    </section>
  );
}

function ReviewPanel({
  id,
  call,
  token,
  onClose,
  onChanged,
}: {
  id: string | null;
  call: AdminCall;
  token: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [r, setR] = useState<AdminReviewDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState('');
  const [enlarged, setEnlarged] = useState<string | null>(null);

  useEffect(() => {
    setR(null);
    if (!id) return;
    call<AdminReviewDetail>(`/admin/reviews/${id}`)
      .then((d) => {
        setR(d);
        setResponse(d.adminResponse?.body ?? '');
      })
      .catch((e) => toast.error('Could not open the review', apiMessage(e)));
  }, [id, call, toast]);

  async function act(labelText: string, path: string, init: RequestInit, done?: string) {
    setBusy(true);
    try {
      const next = await call<AdminReviewDetail | { deleted: true }>(path, init);
      // Ratings and pages on the storefront refresh straight away.
      void fetch('/api/revalidate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      if ('deleted' in next) onClose();
      else setR(next);
      if (done) toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(labelText, apiMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function moderate(action: ReviewModerationAction) {
    let reason: string | undefined;
    if (action === 'reject' || action === 'hide') {
      const v = window.prompt(
        action === 'reject'
          ? 'Why can this review not be published? The customer will see this reason.'
          : 'Why is this review being hidden? (kept in the moderation log)',
      );
      if (!v || v.trim().length < 3) return;
      reason = v.trim();
    }
    const done = {
      approve: 'Review published',
      reject: 'Review rejected',
      hide: 'Review hidden',
      restore: 'Review restored',
    }[action];
    void act(
      'Could not update the review',
      `/admin/reviews/${r!.id}/moderation`,
      { method: 'PATCH', body: JSON.stringify({ action, reason }) },
      done,
    );
  }

  return (
    <Overlay
      open={!!id}
      onClose={onClose}
      label="Review details"
      className="m-0 ml-auto h-full max-h-none w-full max-w-2xl"
    >
      <div className="bg-ivory-50 flex h-full flex-col">
        <header className="border-cocoa-100 flex items-start justify-between gap-4 border-b px-6 py-5">
          <div>
            <p className="eyebrow">Review</p>
            <h2 className="mt-1 text-2xl">{r?.product.name ?? '…'}</h2>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </header>
        {!r ? (
          <p className="text-cocoa-300 p-6 text-sm">Loading…</p>
        ) : (
          <div
            className="flex-1 space-y-7 overflow-y-auto px-6 py-6 text-sm"
            data-testid="review-panel"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={cn(
                  'px-2 py-0.5 text-[10px] uppercase tracking-[0.12em]',
                  STATUS_TONE[r.status],
                )}
                data-testid="panel-status"
              >
                {r.status.toLowerCase()}
              </span>
              <Stars value={r.rating} size={16} />
              <span className="text-cocoa-400 text-xs">
                {r.author} · {r.verifiedPurchase ? 'Verified purchase' : 'Not verified'} · Submitted{' '}
                {formatReviewDate(r.submittedAt)}
                {r.purchased.orderNumber ? ` · Order ${r.purchased.orderNumber}` : ''}
              </span>
            </div>
            <div>
              {r.title && <h3 className="font-display text-2xl">{r.title}</h3>}
              {/* Rendered as text exactly as the customer wrote it; admins cannot edit it. */}
              <p className="text-cocoa-600 mt-2 whitespace-pre-line leading-relaxed">{r.body}</p>
              <p className="text-cocoa-400 mt-2 text-xs">
                Purchased:{' '}
                {[r.purchased.color, r.purchased.size && `Size ${r.purchased.size}`]
                  .filter(Boolean)
                  .join(' · ') || '—'}
                {r.helpfulCount ? ` · ${r.helpfulCount} found it helpful` : ''}
              </p>
              {r.status === 'REJECTED' && r.rejectionReason && (
                <p className="text-danger mt-2 text-xs">Rejected: {r.rejectionReason}</p>
              )}
            </div>

            {r.photos.length > 0 && (
              <div>
                <p className={label}>Customer photos</p>
                <ul className="grid grid-cols-3 gap-3">
                  {r.photos.map((p) => (
                    <li key={p.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setEnlarged(p.largeUrl)}
                        className="bg-ivory-300 relative block aspect-square w-full overflow-hidden"
                        aria-label="Enlarge photo"
                      >
                        <img
                          src={p.mediumUrl}
                          alt=""
                          className={cn(
                            'absolute inset-0 h-full w-full object-cover',
                            p.hidden && 'opacity-30',
                          )}
                        />
                        {p.hidden && (
                          <span className="bg-cocoa-700 text-ivory-50 absolute left-1 top-1 px-1.5 text-[10px] uppercase">
                            Hidden
                          </span>
                        )}
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          let reason: string | undefined;
                          if (!p.hidden) {
                            const v = window.prompt(
                              'Why is this photo being removed? (kept in the moderation log)',
                            );
                            if (!v || v.trim().length < 3) return;
                            reason = v.trim();
                          }
                          void act(
                            'Could not update the photo',
                            `/admin/reviews/${r.id}/photos/${p.id}`,
                            {
                              method: 'PATCH',
                              body: JSON.stringify({ hidden: !p.hidden, reason }),
                            },
                            p.hidden ? 'Photo restored' : 'Photo removed',
                          );
                        }}
                      >
                        {p.hidden ? 'Restore photo' : 'Remove photo…'}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {/* Approve/reject exist only for reviews written before automatic publishing. */}
              {r.status === 'PENDING' && (
                <>
                  <Button onClick={() => moderate('approve')} loading={busy}>
                    Approve & publish
                  </Button>
                  <Button variant="secondary" onClick={() => moderate('reject')} disabled={busy}>
                    Reject…
                  </Button>
                </>
              )}
              {r.status === 'PUBLISHED' && (
                <Button variant="secondary" onClick={() => moderate('hide')} disabled={busy}>
                  Hide…
                </Button>
              )}
              {r.status === 'HIDDEN' && (
                <Button onClick={() => moderate('restore')} loading={busy}>
                  Restore
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  const reason = window.prompt(
                    'Why is this review being deleted? Only for spam, abuse or legal reasons.',
                  );
                  if (!reason || reason.trim().length < 3) return;
                  void act(
                    'Could not delete the review',
                    `/admin/reviews/${r.id}`,
                    { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) },
                    'Review deleted',
                  );
                }}
              >
                Delete…
              </Button>
            </div>

            <div>
              <label className={label} htmlFor="admin-response">
                Official response {r.status !== 'PUBLISHED' && '(shown while the review is public)'}
              </label>
              <textarea
                id="admin-response"
                rows={3}
                maxLength={1000}
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
              />
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || !response.trim()}
                  onClick={() =>
                    void act(
                      'Could not save the response',
                      `/admin/reviews/${r.id}/response`,
                      { method: 'POST', body: JSON.stringify({ response }) },
                      'Response saved',
                    )
                  }
                >
                  Save response
                </Button>
                {r.adminResponse && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setResponse('');
                      void act(
                        'Could not remove the response',
                        `/admin/reviews/${r.id}/response`,
                        { method: 'POST', body: JSON.stringify({ response: '' }) },
                        'Response removed',
                      );
                    }}
                  >
                    Remove response
                  </Button>
                )}
              </div>
            </div>

            {r.reports.length > 0 && (
              <div>
                <p className={label}>Reports</p>
                <ul className="divide-cocoa-100 border-cocoa-100 divide-y border">
                  {r.reports.map((x) => (
                    <li key={x.id} className="flex items-start justify-between gap-3 p-3 text-xs">
                      <span>
                        <span className="font-medium">{REVIEW_REPORT_LABELS[x.reason]}</span>
                        {x.details && <span className="text-cocoa-400 block">{x.details}</span>}
                      </span>
                      <span className="text-cocoa-400 whitespace-nowrap">
                        {x.status.toLowerCase()} · {formatReviewDate(x.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
                {r.openReports > 0 && (
                  <div className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          'Could not update reports',
                          `/admin/reviews/${r.id}/reports`,
                          { method: 'PATCH', body: JSON.stringify({ action: 'resolve' }) },
                          'Reports resolved',
                        )
                      }
                    >
                      Mark resolved
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          'Could not update reports',
                          `/admin/reviews/${r.id}/reports`,
                          { method: 'PATCH', body: JSON.stringify({ action: 'dismiss' }) },
                          'Reports dismissed',
                        )
                      }
                    >
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div>
              <p className={label}>Moderation history</p>
              <ol className="text-cocoa-400 space-y-1 text-xs">
                {r.history.map((h, i) => (
                  <li key={i}>
                    {formatReviewDate(h.at)} · {h.by} ·{' '}
                    {h.action.replace(/^(admin|customer)\./, '').replace(/_/g, ' ')}
                    {h.toStatus && h.fromStatus !== h.toStatus
                      ? ` → ${h.toStatus.toLowerCase()}`
                      : ''}
                    {h.reason ? ` — “${h.reason}”` : ''}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
      {enlarged && (
        <button
          type="button"
          onClick={() => setEnlarged(null)}
          className="bg-cocoa-800/90 fixed inset-0 z-10 flex items-center justify-center p-6"
          aria-label="Close enlarged photo"
        >
          <img src={enlarged} alt="" className="max-h-full max-w-full object-contain" />
        </button>
      )}
    </Overlay>
  );
}
