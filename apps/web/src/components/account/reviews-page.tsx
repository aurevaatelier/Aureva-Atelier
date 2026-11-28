'use client';

/* eslint-disable @next/next/no-img-element -- signed Cloudinary thumbnails */
import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { AccountReviews, OwnReview, ReviewStatus, ReviewableItem } from '@aureva/shared';
import { ReviewForm, type ReviewTarget } from '@/components/reviews/review-form';
import { Stars } from '@/components/reviews/stars';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { formatReviewDate, refreshStorefrontRatings } from '@/lib/reviews';

const STATUS: Record<ReviewStatus, { label: string; tone: string; note: string }> = {
  // Only reviews written before automatic publishing can still be in this state.
  PENDING: {
    label: 'Submitted',
    tone: 'bg-champagne-100 text-cocoa-700',
    note: 'Saving an edit publishes it.',
  },
  PUBLISHED: {
    label: 'Published',
    tone: 'bg-cocoa-600 text-ivory-50',
    note: 'Visible on the product page.',
  },
  REJECTED: {
    label: 'Not published',
    tone: 'bg-danger/10 text-danger',
    note: 'Not shown on the product page.',
  },
  HIDDEN: {
    label: 'Hidden',
    tone: 'bg-ivory-300 text-cocoa-600',
    note: 'Hidden by our team. You can still edit it; contact us if you think this is a mistake.',
  },
};

export function MyReviewsPage() {
  const toast = useToast();
  const [data, setData] = useState<AccountReviews | null>(null);
  const [prefs, setPrefs] = useState<boolean | null>(null);
  const [form, setForm] = useState<{ target: ReviewTarget; existing: OwnReview | null } | null>(
    null,
  );

  const load = useCallback(async () => {
    try {
      setData(await clientFetch<AccountReviews>('/account/reviews'));
    } catch (e) {
      toast.error('Could not load your reviews', errorMessage(e));
    }
  }, [toast]);

  useEffect(() => {
    void load();
    clientFetch<{ reviewEmails: boolean }>('/account/review-preferences')
      .then((p) => setPrefs(p.reviewEmails))
      .catch(() => undefined);
  }, [load]);

  async function remove(r: OwnReview) {
    if (!window.confirm(`Delete your review of ${r.product.name}? This cannot be undone.`)) return;
    try {
      await clientFetch(`/reviews/${r.id}`, { method: 'DELETE' });
      refreshStorefrontRatings();
      toast.success('Review deleted');
      await load();
    } catch (e) {
      toast.error('Could not delete the review', errorMessage(e));
    }
  }

  async function togglePrefs(on: boolean) {
    setPrefs(on);
    try {
      await clientFetch('/account/review-preferences', {
        method: 'PATCH',
        body: JSON.stringify({ reviewEmails: on }),
      });
    } catch (e) {
      setPrefs(!on);
      toast.error('Could not save', errorMessage(e));
    }
  }

  const toWrite = data?.eligible.filter((e) => !e.reviewId) ?? [];
  const targetOf = (e: ReviewableItem): ReviewTarget => ({
    productId: e.productId,
    productName: e.productName,
    imageUrl: e.imageUrl,
    color: e.color,
    size: e.size,
  });

  return (
    <div>
      <p className="eyebrow">My account</p>
      <h1 className="mt-2 text-4xl">My Reviews</h1>

      {!data ? (
        <p className="text-cocoa-300 mt-10 text-sm">Loading…</p>
      ) : (
        <>
          <section aria-labelledby="to-review" className="mt-10">
            <h2 id="to-review" className="border-cocoa-100 border-b pb-3 text-2xl">
              Waiting for your review
            </h2>
            {toWrite.length === 0 ? (
              <p className="text-cocoa-400 py-6 text-sm">
                {data.eligible.length
                  ? 'You have reviewed everything you received. Thank you!'
                  : 'Pieces you receive will appear here, ready to review.'}
              </p>
            ) : (
              <ul className="divide-cocoa-100 divide-y" data-testid="eligible-list">
                {toWrite.map((e) => (
                  <li key={e.productId} className="flex items-center gap-4 py-5">
                    <Thumb src={e.imageUrl} alt={e.productName} />
                    <div className="min-w-0 flex-1 text-sm">
                      <Link
                        href={`/products/${e.productSlug}`}
                        className="font-display hover:text-champagne-600 text-lg"
                      >
                        {e.productName}
                      </Link>
                      <p className="text-cocoa-400 text-xs">
                        {[e.color, e.size && `Size ${e.size}`].filter(Boolean).join(' · ')} ·
                        Delivered {formatReviewDate(e.deliveredAt)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => setForm({ target: targetOf(e), existing: null })}
                    >
                      Write a review
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="your-reviews" className="mt-12">
            <h2 id="your-reviews" className="border-cocoa-100 border-b pb-3 text-2xl">
              Your reviews
            </h2>
            {data.reviews.length === 0 ? (
              <p className="text-cocoa-400 py-6 text-sm">You have not written any reviews yet.</p>
            ) : (
              <ul className="divide-cocoa-100 divide-y" data-testid="own-reviews">
                {data.reviews.map((r) => {
                  const s = STATUS[r.status];
                  return (
                    <li key={r.id} className="py-6" data-status={r.status}>
                      <div className="flex gap-4">
                        <Thumb src={r.product.imageUrl} alt={r.product.name} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Link
                              href={`/products/${r.product.slug}`}
                              className="font-display hover:text-champagne-600 text-lg"
                            >
                              {r.product.name}
                            </Link>
                            <span
                              className={cn(
                                'px-2 py-0.5 text-[10px] uppercase tracking-[0.14em]',
                                s.tone,
                              )}
                              data-testid="review-status"
                            >
                              {s.label}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <Stars value={r.rating} />
                            {r.title && <span className="text-sm font-medium">{r.title}</span>}
                          </div>
                          <p className="text-cocoa-600 mt-2 line-clamp-3 whitespace-pre-line text-sm leading-relaxed">
                            {r.body}
                          </p>
                          {r.photos.length > 0 && (
                            <ul className="mt-3 flex gap-2">
                              {r.photos.map((p) => (
                                <li
                                  key={p.id}
                                  className={cn(
                                    'bg-ivory-300 relative size-14 overflow-hidden',
                                    p.hidden && 'opacity-40',
                                  )}
                                >
                                  <img
                                    src={p.thumbUrl}
                                    alt=""
                                    className="absolute inset-0 h-full w-full object-cover"
                                  />
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="text-cocoa-400 mt-3 text-xs">
                            Submitted {formatReviewDate(r.submittedAt)} · {s.note}
                          </p>
                          {r.status === 'REJECTED' && r.rejectionReason && (
                            <p className="text-danger mt-2 text-xs" role="note">
                              Reason: {r.rejectionReason}
                            </p>
                          )}
                          {r.adminResponse && (
                            <p className="border-champagne-300 text-cocoa-600 mt-3 border-l-2 pl-3 text-xs">
                              <span className="font-medium">Aureva Atelier replied:</span>{' '}
                              {r.adminResponse.body}
                            </p>
                          )}
                          <div className="mt-3 flex gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setForm({
                                  target: {
                                    productId: r.product.id,
                                    productName: r.product.name,
                                    imageUrl: r.product.imageUrl,
                                    color: r.purchased.color,
                                    size: r.purchased.size,
                                  },
                                  existing: r,
                                })
                              }
                            >
                              Edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => void remove(r)}>
                              Delete
                            </Button>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {prefs !== null && (
            <label className="border-cocoa-100 mt-12 flex items-start gap-3 border p-4 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={prefs}
                onChange={(e) => void togglePrefs(e.target.checked)}
              />
              <span>
                <span className="text-cocoa-600 font-medium">E-mail me about reviews</span>
                <span className="text-cocoa-400 block text-xs">
                  An invitation after delivery, and a note when your review is published or
                  answered.
                </span>
              </span>
            </label>
          )}
        </>
      )}

      {form && (
        <ReviewForm
          open
          onClose={() => setForm(null)}
          target={form.target}
          existing={form.existing}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return (
    <div className="bg-ivory-300 relative h-20 w-[60px] shrink-0 overflow-hidden">
      {src && <Image src={src} alt={alt} fill sizes="60px" className="object-cover" />}
    </div>
  );
}
