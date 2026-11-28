'use client';

/* eslint-disable @next/next/no-img-element -- signed Cloudinary thumbnails at fixed sizes */
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  REVIEW_PAGE_SIZE,
  REVIEW_REPORT_LABELS,
  REVIEW_REPORT_REASONS,
} from '@aureva/shared/dist/review-constants';
import type {
  AccountReviews,
  GalleryPhoto,
  OwnReview,
  PublicReview,
  RatingSummary,
  ReviewPage,
  ReviewReportReason,
  ReviewSort,
} from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { API_URL } from '@/lib/api';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { formatReviewDate } from '@/lib/reviews';
import type { ReviewTarget } from './review-form';
// Loaded only when a visitor opens them, keeping the product page light.
const Lightbox = dynamic(() => import('./lightbox').then((m) => m.Lightbox), { ssr: false });
const ReviewForm = dynamic(() => import('./review-form').then((m) => m.ReviewForm), { ssr: false });
import { Stars } from './stars';

type Filter = { rating?: number; withPhotos?: boolean; verified?: boolean };

const SORTS: [ReviewSort, string][] = [
  ['recent', 'Most recent'],
  ['highest', 'Highest rating'],
  ['lowest', 'Lowest rating'],
  ['helpful', 'Most helpful'],
];

function query(f: Filter, sort: ReviewSort, page: number) {
  const q = new URLSearchParams({ sort, page: String(page), pageSize: String(REVIEW_PAGE_SIZE) });
  if (f.rating) q.set('rating', String(f.rating));
  if (f.withPhotos) q.set('withPhotos', 'true');
  if (f.verified) q.set('verified', 'true');
  return q.toString();
}

/** Public reads go through clientFetch so a signed-in customer also gets their vote state. */
const fetchJson = <T,>(path: string) =>
  clientFetch<T>(path).catch(async () => {
    const r = await fetch(`${API_URL}${path}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('Could not load reviews');
    return (await r.json()) as T;
  });

export function ProductReviews({
  productId,
  productName,
  fallbackImage,
  initialSummary,
  initialPage,
}: {
  productId: string;
  productName: string;
  fallbackImage: string | null;
  initialSummary: RatingSummary;
  initialPage: ReviewPage;
}) {
  const { user, ready } = useAuth();
  const toast = useToast();
  const [summary, setSummary] = useState(initialSummary);
  const [page, setPage] = useState(initialPage);
  const [filter, setFilter] = useState<Filter>({});
  const [sort, setSort] = useState<ReviewSort>('recent');
  const [loading, setLoading] = useState(false);
  const [gallery, setGallery] = useState<GalleryPhoto[]>([]);
  const [lightbox, setLightbox] = useState<{ photos: GalleryPhoto[]; index: number } | null>(null);
  const [mine, setMine] = useState<{ target: ReviewTarget | null; own: OwnReview | null } | null>(
    null,
  );
  const [formOpen, setFormOpen] = useState(false);
  const [reporting, setReporting] = useState<PublicReview | null>(null);

  const base = `/products/${productId}/reviews`;

  const load = useCallback(
    async (f: Filter, s: ReviewSort, p: number) => {
      setLoading(true);
      try {
        const next = await fetchJson<ReviewPage>(`${base}?${query(f, s, p)}`);
        setPage((prev) => (p === 1 ? next : { ...next, items: [...prev.items, ...next.items] }));
      } catch (e) {
        toast.error('Could not load reviews', errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [base, toast],
  );

  // Refresh with the viewer's vote state once we know who is signed in.
  useEffect(() => {
    if (ready && user) void load(filter, sort, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user]);

  useEffect(() => {
    if (!summary.photoCount) return;
    fetchJson<{ items: GalleryPhoto[] }>(`${base}/photos`)
      .then((g) => setGallery(g.items))
      .catch(() => undefined);
  }, [base, summary.photoCount]);

  // What this customer can do here: write, edit, or nothing (not a buyer).
  useEffect(() => {
    if (!ready || !user) return setMine(null);
    clientFetch<AccountReviews>('/account/reviews')
      .then((a) => {
        const own = a.reviews.find((r) => r.product.id === productId) ?? null;
        const e = a.eligible.find((x) => x.productId === productId);
        setMine({
          own,
          target: e
            ? {
                productId,
                productName,
                imageUrl: e.imageUrl ?? fallbackImage,
                color: e.color,
                size: e.size,
              }
            : own
              ? {
                  productId,
                  productName,
                  imageUrl: own.product.imageUrl,
                  color: own.purchased.color,
                  size: own.purchased.size,
                }
              : null,
        });
      })
      .catch(() => setMine(null));
  }, [ready, user, productId, productName, fallbackImage]);

  function applyFilter(f: Filter) {
    setFilter(f);
    void load(f, sort, 1);
  }

  async function refreshSummary() {
    setSummary(await fetchJson<RatingSummary>(`${base}/summary`));
  }

  async function toggleHelpful(r: PublicReview) {
    if (!user) return toast.info('Sign in to mark reviews as helpful.');
    const on = !r.viewer.votedHelpful;
    try {
      const res = await clientFetch<{ helpfulCount: number; votedHelpful: boolean }>(
        `/reviews/${r.id}/helpful`,
        { method: on ? 'POST' : 'DELETE' },
      );
      setPage((p) => ({
        ...p,
        items: p.items.map((x) =>
          x.id === r.id
            ? {
                ...x,
                helpfulCount: res.helpfulCount,
                viewer: { ...x.viewer, votedHelpful: res.votedHelpful },
              }
            : x,
        ),
      }));
    } catch (e) {
      toast.error('Could not save your vote', errorMessage(e));
    }
  }

  const reviewPhotos = useCallback(
    (r: PublicReview): GalleryPhoto[] =>
      r.photos.map((p) => ({
        ...p,
        review: { id: r.id, author: r.author, rating: r.rating, title: r.title, body: r.body },
      })),
    [],
  );

  const writeButton = useMemo(() => {
    if (!ready) return null;
    if (!user) {
      return (
        <Link href={`/account?next=${encodeURIComponent(`/products`)}`} className="inline-block">
          <Button variant="secondary">Sign in to write a review</Button>
        </Link>
      );
    }
    if (mine?.own) {
      return (
        <div className="text-sm">
          <p className="text-cocoa-400">
            You reviewed this piece{' '}
            <span className="text-cocoa-600">
              (
              {mine.own.status === 'PUBLISHED'
                ? 'published'
                : mine.own.status === 'PENDING'
                  ? 'awaiting approval'
                  : mine.own.status.toLowerCase()}
              )
            </span>
            .
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-4 mt-2"
            onClick={() => setFormOpen(true)}
          >
            Edit your review
          </Button>
        </div>
      );
    }
    if (mine?.target) return <Button onClick={() => setFormOpen(true)}>Write a review</Button>;
    if (mine) {
      return (
        <p className="text-cocoa-400 max-w-xs text-sm">
          Reviews come from customers who have received this piece, so every review is a verified
          purchase.
        </p>
      );
    }
    return null;
  }, [ready, user, mine]);

  const empty = summary.count === 0;
  const activeLabel = filter.rating
    ? `${filter.rating} star`
    : filter.withPhotos
      ? 'with photos'
      : filter.verified
        ? 'verified'
        : null;

  return (
    <section
      id="reviews"
      aria-labelledby="reviews-title"
      className="border-cocoa-100 scroll-mt-28 border-t pt-14 sm:pt-16"
    >
      <div className="grid gap-10 lg:grid-cols-[320px_1fr] lg:gap-16">
        {/* Summary */}
        <div>
          <p className="eyebrow">Customer reviews</p>
          <h2 id="reviews-title" className="mt-2 text-3xl sm:text-4xl">
            {empty ? 'No reviews yet' : 'What customers say'}
          </h2>
          {empty ? (
            <p className="text-cocoa-400 mt-3 text-sm leading-relaxed">
              Be the first to share your experience with this piece.
            </p>
          ) : (
            <>
              <div className="mt-5 flex items-end gap-4">
                <span className="font-display text-6xl leading-none" data-testid="review-average">
                  {summary.average!.toFixed(1)}
                </span>
                <div className="pb-1">
                  <Stars value={summary.average!} size={18} />
                  <p className="text-cocoa-400 mt-1 text-xs" data-testid="review-count">
                    {summary.count} review{summary.count === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <ul className="mt-6 space-y-1.5" aria-label="Rating distribution">
                {([5, 4, 3, 2, 1] as const).map((n) => {
                  const c = summary.distribution[n];
                  const pct = summary.count ? Math.round((c / summary.count) * 100) : 0;
                  return (
                    <li key={n}>
                      <button
                        type="button"
                        disabled={!c}
                        onClick={() => applyFilter(filter.rating === n ? {} : { rating: n })}
                        aria-pressed={filter.rating === n}
                        aria-label={`${n} star: ${c} review${c === 1 ? '' : 's'} (${pct}%). Show only these.`}
                        className="group flex w-full items-center gap-3 text-xs disabled:cursor-default"
                      >
                        <span className="text-cocoa-500 w-9 shrink-0 text-left">{n} ★</span>
                        <span className="bg-ivory-300 relative h-1.5 flex-1 overflow-hidden rounded-full">
                          <span
                            className={cn(
                              'bg-champagne-400 absolute inset-y-0 left-0 rounded-full transition-[width]',
                              filter.rating === n && 'bg-champagne-600',
                            )}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="text-cocoa-400 group-enabled:group-hover:text-cocoa-700 w-8 text-right tabular-nums">
                          {c}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <div className="mt-7">{writeButton}</div>
        </div>

        <div className="min-w-0">
          {/* Customer photos */}
          {gallery.length > 0 && (
            <div className="mb-10">
              <h3 className="tracking-luxe text-cocoa-500 text-[11px] font-medium uppercase">
                Customer photos <span className="text-cocoa-300">({summary.photoCount})</span>
              </h3>
              <ul
                className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-6"
                data-testid="review-gallery"
              >
                {gallery.slice(0, 12).map((p, i) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setLightbox({ photos: gallery, index: i })}
                      aria-label={`Open customer photo ${i + 1} of ${gallery.length}`}
                      className="bg-ivory-300 focus-visible:outline-champagne-500 relative block aspect-square w-full overflow-hidden focus-visible:outline focus-visible:outline-2"
                    >
                      <img
                        src={p.thumbUrl}
                        alt=""
                        loading="lazy"
                        width={160}
                        height={160}
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 hover:scale-105"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!empty && (
            <>
              <div className="border-cocoa-100 flex flex-wrap items-center justify-between gap-3 border-b pb-4">
                <div role="group" aria-label="Filter reviews" className="flex flex-wrap gap-2">
                  {[
                    { label: 'All', f: {} as Filter, on: !activeLabel },
                    { label: 'With photos', f: { withPhotos: true }, on: !!filter.withPhotos },
                    { label: 'Verified', f: { verified: true }, on: !!filter.verified },
                    ...([5, 4, 3, 2, 1] as const).map((n) => ({
                      label: `${n} ★`,
                      f: { rating: n },
                      on: filter.rating === n,
                    })),
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      aria-pressed={chip.on}
                      onClick={() => applyFilter(chip.on && chip.label !== 'All' ? {} : chip.f)}
                      className={cn(
                        'h-8 border px-3 text-xs transition-colors',
                        chip.on
                          ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                          : 'border-cocoa-100 text-cocoa-500 hover:border-cocoa-300',
                      )}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <label className="text-cocoa-400 flex items-center gap-2 text-xs">
                  Sort by
                  <select
                    value={sort}
                    onChange={(e) => {
                      const s = e.target.value as ReviewSort;
                      setSort(s);
                      void load(filter, s, 1);
                    }}
                    className="border-cocoa-100 bg-ivory-50 text-cocoa-600 h-8 border px-2 text-xs"
                  >
                    {SORTS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <p className="text-cocoa-400 mt-3 text-xs" aria-live="polite">
                {page.total} review{page.total === 1 ? '' : 's'}
                {activeLabel ? ` · ${activeLabel}` : ''}
              </p>

              {page.items.length === 0 ? (
                <p className="text-cocoa-400 py-10 text-sm">No reviews match this filter.</p>
              ) : (
                <ol
                  className="divide-cocoa-100 divide-y"
                  data-testid="review-list"
                  aria-busy={loading}
                >
                  {page.items.map((r) => (
                    <ReviewItem
                      key={r.id}
                      r={r}
                      onHelpful={() => void toggleHelpful(r)}
                      onReport={() =>
                        user ? setReporting(r) : toast.info('Sign in to report a review.')
                      }
                      onPhoto={(i) => setLightbox({ photos: reviewPhotos(r), index: i })}
                    />
                  ))}
                </ol>
              )}
              {page.hasMore && (
                <div className="mt-6 text-center">
                  <Button
                    variant="secondary"
                    loading={loading}
                    onClick={() => void load(filter, sort, page.page + 1)}
                  >
                    Load more reviews
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {lightbox && (
        <Lightbox
          photos={lightbox.photos}
          index={lightbox.index}
          onIndex={(i) => setLightbox((l) => (l ? { ...l, index: i } : l))}
          onClose={() => setLightbox(null)}
        />
      )}
      {mine?.target && (
        <ReviewForm
          open={formOpen}
          onClose={() => setFormOpen(false)}
          target={mine.target}
          existing={mine.own}
          onSaved={(own) => {
            setMine((m) => (m ? { ...m, own } : m));
            void refreshSummary();
            void load(filter, sort, 1);
          }}
        />
      )}
      <ReportDialog
        review={reporting}
        onClose={() => setReporting(null)}
        onDone={(id) =>
          setPage((p) => ({
            ...p,
            items: p.items.map((x) =>
              x.id === id ? { ...x, viewer: { ...x.viewer, reported: true } } : x,
            ),
          }))
        }
      />
    </section>
  );
}

function ReviewItem({
  r,
  onHelpful,
  onReport,
  onPhoto,
}: {
  r: PublicReview;
  onHelpful: () => void;
  onReport: () => void;
  onPhoto: (i: number) => void;
}) {
  const purchased = [r.purchased.color, r.purchased.size && `Size ${r.purchased.size}`]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="py-7" data-testid="review-item">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars value={r.rating} />
        {r.title && <h3 className="font-display text-xl leading-snug">{r.title}</h3>}
      </div>
      <p className="text-cocoa-400 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="text-cocoa-600 font-medium">{r.author}</span>
        {r.verifiedPurchase && (
          <span className="text-champagne-700 bg-champagne-50 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.14em]">
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden fill="none">
              <path d="M2.5 6.2l2.2 2.2 4.8-5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            Verified purchase
          </span>
        )}
        <span aria-hidden>·</span>
        <time dateTime={r.publishedAt}>{formatReviewDate(r.publishedAt)}</time>
        {purchased && (
          <>
            <span aria-hidden>·</span>
            <span>{purchased}</span>
          </>
        )}
      </p>
      {/* Plain text: React escapes it, newlines are kept. */}
      <p className="text-cocoa-600 mt-3 whitespace-pre-line text-[15px] leading-relaxed">
        {r.body}
      </p>
      {r.photos.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {r.photos.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onPhoto(i)}
                aria-label={`Open photo ${i + 1} from ${r.author}'s review`}
                className="bg-ivory-300 relative block size-20 overflow-hidden"
              >
                <img
                  src={p.thumbUrl}
                  alt=""
                  loading="lazy"
                  width={80}
                  height={80}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {r.adminResponse && (
        <div className="border-champagne-300 bg-ivory-100 mt-4 border-l-2 px-4 py-3 text-sm">
          <p className="tracking-luxe text-cocoa-500 text-[10px] font-medium uppercase">
            Response from Aureva Atelier
          </p>
          <p className="text-cocoa-600 mt-1.5 whitespace-pre-line leading-relaxed">
            {r.adminResponse.body}
          </p>
        </div>
      )}
      <div className="text-cocoa-400 mt-4 flex items-center gap-5 text-xs">
        {r.viewer.isOwn ? (
          <span>Your review{r.helpfulCount ? ` · ${r.helpfulCount} found this helpful` : ''}</span>
        ) : (
          <>
            <button
              type="button"
              onClick={onHelpful}
              aria-pressed={r.viewer.votedHelpful}
              className={cn(
                'hover:text-cocoa-700 inline-flex items-center gap-1.5',
                r.viewer.votedHelpful && 'text-cocoa-700',
              )}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                aria-hidden
                fill={r.viewer.votedHelpful ? 'currentColor' : 'none'}
              >
                <path
                  d="M5 7l3-5.5c1 0 1.7.8 1.5 1.8L9 6h4.2c.9 0 1.5.8 1.3 1.7l-1.2 5.5c-.1.5-.6.8-1.1.8H5V7zM1.5 7H5v7H1.5z"
                  stroke="currentColor"
                  strokeWidth="1.1"
                  strokeLinejoin="round"
                />
              </svg>
              Helpful{r.helpfulCount ? ` (${r.helpfulCount})` : ''}
            </button>
            {r.viewer.reported ? (
              <span>Reported — thank you</span>
            ) : (
              <button
                type="button"
                onClick={onReport}
                className="hover:text-cocoa-700 underline-offset-2 hover:underline"
              >
                Report
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function ReportDialog({
  review,
  onClose,
  onDone,
}: {
  review: PublicReview | null;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const toast = useToast();
  const [reason, setReason] = useState<ReviewReportReason>('SPAM');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    if (!review) return;
    setBusy(true);
    try {
      await clientFetch(`/reviews/${review.id}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason, details: details.trim() || undefined }),
      });
      toast.success('Thank you', 'Our team will take a look.');
      onDone(review.id);
      onClose();
    } catch (e) {
      toast.error('Could not send your report', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={!!review}
      onClose={onClose}
      title="Report this review"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void send()} loading={busy}>
            Send report
          </Button>
        </>
      }
    >
      <fieldset className="space-y-2">
        <legend className="text-cocoa-500 mb-2">What is wrong with it?</legend>
        {REVIEW_REPORT_REASONS.map((r) => (
          <label key={r} className="flex items-center gap-3">
            <input
              type="radio"
              name="report-reason"
              checked={reason === r}
              onChange={() => setReason(r)}
            />
            {REVIEW_REPORT_LABELS[r]}
          </label>
        ))}
      </fieldset>
      <label className="mt-4 block">
        <span className="text-cocoa-400 text-xs">Details (optional)</span>
        <textarea
          value={details}
          maxLength={500}
          rows={3}
          onChange={(e) => setDetails(e.target.value)}
          className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 mt-1 w-full border p-2 text-sm focus:outline-none"
        />
      </label>
    </Modal>
  );
}
