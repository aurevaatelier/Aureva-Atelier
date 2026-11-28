'use client';

/* eslint-disable @next/next/no-img-element -- previews are local object URLs or signed Cloudinary URLs */
import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  REVIEW_BODY_MAX,
  REVIEW_BODY_MIN,
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_TITLE_MAX,
} from '@aureva/shared/dist/review-constants';
import type { OwnReview, UploadedReviewPhoto } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { Overlay } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { clientFetch, errorMessage } from '@/lib/client-api';
import { cn } from '@/lib/cn';
import { refreshStorefrontRatings, uploadReviewPhoto } from '@/lib/reviews';
import { StarInput } from './stars';

export interface ReviewTarget {
  productId: string;
  productName: string;
  imageUrl: string | null;
  color: string | null;
  size: string | null;
}

interface Tile {
  key: string;
  preview: string;
  status: 'uploading' | 'done' | 'error';
  progress: number;
  file?: File;
  photoId?: string;
  /** already attached to the review being edited (removing it just detaches it) */
  existing?: boolean;
  error?: string;
}

let seq = 0;

interface FormProps {
  onClose: () => void;
  target: ReviewTarget;
  existing?: OwnReview | null;
  onSaved: (review: OwnReview) => void;
  /** a rating already chosen elsewhere (the homepage review popup) */
  initialRating?: number;
  /** the caller shows its own confirmation instead of a toast */
  quiet?: boolean;
}

/**
 * Write or edit a review. One component for the product page, My Reviews, order details and the
 * homepage review popup (which embeds ReviewFormBody in its own sheet). Valid reviews are
 * published as soon as they are submitted.
 */
export function ReviewForm({ open, ...props }: FormProps & { open: boolean }) {
  return (
    <Overlay
      open={open}
      onClose={props.onClose}
      label={props.existing ? 'Edit your review' : 'Write a review'}
      className="m-0 h-full max-h-none w-full max-w-none sm:m-auto sm:h-auto sm:max-h-[92vh] sm:max-w-2xl"
    >
      {open && <ReviewFormBody {...props} />}
    </Overlay>
  );
}

export function ReviewFormBody({
  onClose,
  target,
  existing,
  onSaved,
  initialRating,
  quiet,
}: FormProps) {
  const toast = useToast();
  const ids = { rating: useId(), title: useId(), body: useId() };
  const [rating, setRating] = useState(existing?.rating ?? initialRating ?? 0);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [tiles, setTiles] = useState<Tile[]>(() =>
    (existing?.photos ?? []).map((p) => ({
      key: `e${p.id}`,
      preview: p.thumbUrl,
      status: 'done',
      progress: 1,
      photoId: p.id,
      existing: true,
    })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const submitted = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Free local previews when the form closes.
  useEffect(
    () => () =>
      tiles.forEach((t) => t.preview.startsWith('blob:') && URL.revokeObjectURL(t.preview)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const patch = (key: string, p: Partial<Tile>) =>
    setTiles((ts) => ts.map((t) => (t.key === key ? { ...t, ...p } : t)));

  async function start(tile: Tile) {
    patch(tile.key, { status: 'uploading', progress: 0, error: undefined });
    try {
      const photo: UploadedReviewPhoto = await uploadReviewPhoto(tile.file!, (f) =>
        patch(tile.key, { progress: f }),
      );
      patch(tile.key, { status: 'done', progress: 1, photoId: photo.id });
    } catch (e) {
      patch(tile.key, { status: 'error', error: errorMessage(e, 'Upload failed') });
    }
  }

  function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const room = REVIEW_PHOTO_MAX_COUNT - tiles.length;
    if (room <= 0) return toast.info(`You can add up to ${REVIEW_PHOTO_MAX_COUNT} photos.`);
    const picked = Array.from(files).slice(0, room);
    if (files.length > room)
      toast.info(`Only ${room} more photo${room === 1 ? '' : 's'} can be added.`);
    const fresh: Tile[] = picked.map((file) => ({
      key: `n${++seq}`,
      preview: URL.createObjectURL(file),
      status: 'uploading',
      progress: 0,
      file,
    }));
    setTiles((ts) => [...ts, ...fresh]);
    fresh.forEach((t) => void start(t));
  }

  function remove(t: Tile) {
    setTiles((ts) => ts.filter((x) => x.key !== t.key));
    if (t.preview.startsWith('blob:')) URL.revokeObjectURL(t.preview);
    // A new upload that will not be used is deleted now (attached photos are detached on save).
    if (t.photoId && !t.existing) {
      void clientFetch(`/reviews/photos/${t.photoId}`, { method: 'DELETE' }).catch(() => undefined);
    }
  }

  function validate() {
    const e: Record<string, string> = {};
    if (rating < 1) e.rating = 'Choose a star rating.';
    if (title.trim().length > REVIEW_TITLE_MAX)
      e.title = `Keep the title under ${REVIEW_TITLE_MAX} characters.`;
    const len = body.trim().length;
    if (len < REVIEW_BODY_MIN)
      e.body = `Write at least ${REVIEW_BODY_MIN} characters (${len} so far).`;
    if (len > REVIEW_BODY_MAX) e.body = `Keep it under ${REVIEW_BODY_MAX} characters.`;
    if (tiles.some((t) => t.status === 'uploading'))
      e.photos = 'Wait for your photos to finish uploading.';
    if (tiles.some((t) => t.status === 'error'))
      e.photos = 'Retry or remove the photos that failed.';
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (submitting || submitted.current) return; // no duplicate submissions
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      document.getElementById(e.rating ? ids.rating : e.body ? ids.body : ids.title)?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        rating,
        title: title.trim(),
        body: body.trim(),
        photoIds: tiles.map((t) => t.photoId!).filter(Boolean),
      };
      const saved = await clientFetch<OwnReview>(
        existing ? `/reviews/${existing.id}` : `/products/${target.productId}/reviews`,
        { method: existing ? 'PATCH' : 'POST', body: JSON.stringify(payload) },
      );
      submitted.current = true;
      // Product cards and cached listings pick up the new rating without a redeploy.
      refreshStorefrontRatings();
      if (!quiet) {
        toast.success(
          existing ? 'Review updated' : 'Thank you for your review!',
          existing
            ? 'Your changes have been published.'
            : 'Your review has been published successfully.',
        );
      }
      onSaved(saved);
      if (!quiet) onClose();
    } catch (err) {
      toast.error('Your review was not saved', errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const uploading = tiles.some((t) => t.status === 'uploading');

  return (
    <form
      onSubmit={submit}
      noValidate
      className="bg-ivory-50 shadow-lift flex h-full flex-col sm:h-auto sm:max-h-[92vh]"
    >
      <header className="border-cocoa-100 flex items-start justify-between gap-6 border-b px-6 pb-5 pt-6 sm:px-8">
        <h2 className="text-2xl sm:text-3xl">{existing ? 'Edit your review' : 'Write a review'}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-cocoa-300 hover:text-cocoa-600 -mr-2 p-2"
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
            <path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="1.25" />
          </svg>
        </button>
      </header>

      <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6 sm:px-8">
        <div className="flex items-center gap-4">
          <div className="bg-ivory-300 relative h-20 w-[60px] shrink-0 overflow-hidden">
            {target.imageUrl && (
              <Image src={target.imageUrl} alt="" fill sizes="60px" className="object-cover" />
            )}
          </div>
          <div className="text-sm">
            <p className="font-display text-lg leading-snug">{target.productName}</p>
            <p className="text-cocoa-400 mt-0.5 text-xs">
              {[target.color, target.size && `Size ${target.size}`].filter(Boolean).join(' · ') ||
                'Your purchase'}
            </p>
            <p className="text-champagne-600 mt-1 text-[10px] uppercase tracking-[0.18em]">
              Verified purchase
            </p>
          </div>
        </div>

        <fieldset>
          <legend className="tracking-luxe text-cocoa-400 mb-2 text-[11px] font-medium uppercase">
            Your rating <span aria-hidden>*</span>
          </legend>
          <div id={ids.rating} tabIndex={-1}>
            <StarInput
              value={rating}
              onChange={(n) => {
                setRating(n);
                setErrors((e) => ({ ...e, rating: '' }));
              }}
              invalid={!!errors.rating}
              describedBy={errors.rating ? `${ids.rating}-err` : undefined}
            />
          </div>
          {errors.rating && (
            <p id={`${ids.rating}-err`} role="alert" className="text-danger mt-2 text-xs">
              {errors.rating}
            </p>
          )}
        </fieldset>

        <div>
          <label
            htmlFor={ids.title}
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            Title <span className="normal-case tracking-normal">(optional)</span>
          </label>
          <input
            id={ids.title}
            value={title}
            maxLength={REVIEW_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Sum it up in a few words"
            className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-12 w-full border px-3 text-sm focus:outline-none"
          />
          <p className="text-cocoa-300 mt-1 text-right text-[11px]">
            {title.length}/{REVIEW_TITLE_MAX}
          </p>
        </div>

        <div>
          <label
            htmlFor={ids.body}
            className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase"
          >
            Your review <span aria-hidden>*</span>
          </label>
          <textarea
            id={ids.body}
            value={body}
            rows={6}
            maxLength={REVIEW_BODY_MAX}
            aria-invalid={!!errors.body || undefined}
            aria-describedby={`${ids.body}-help`}
            onChange={(e) => {
              setBody(e.target.value);
              if (errors.body) setErrors((x) => ({ ...x, body: '' }));
            }}
            placeholder="How is the fit, the fabric and the embroidery? How do you wear it?"
            className={cn(
              'border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm leading-relaxed focus:outline-none',
              errors.body && 'border-danger',
            )}
          />
          <div id={`${ids.body}-help`} className="mt-1 flex justify-between gap-4 text-[11px]">
            <span
              role={errors.body ? 'alert' : undefined}
              className={errors.body ? 'text-danger' : 'text-cocoa-300'}
            >
              {errors.body || `At least ${REVIEW_BODY_MIN} characters.`}
            </span>
            <span className="text-cocoa-300">
              {body.length}/{REVIEW_BODY_MAX}
            </span>
          </div>
        </div>

        <div>
          <p className="tracking-luxe text-cocoa-400 mb-2 text-[11px] font-medium uppercase">
            Photos{' '}
            <span className="normal-case tracking-normal">
              (optional, up to {REVIEW_PHOTO_MAX_COUNT})
            </span>
          </p>
          <ul
            className="flex flex-wrap gap-3"
            aria-label="Selected photos"
            data-testid="review-photo-tiles"
          >
            {tiles.map((t, i) => (
              <li key={t.key} className="bg-ivory-300 relative size-24 overflow-hidden">
                <img
                  src={t.preview}
                  alt={`Photo ${i + 1}`}
                  className="absolute inset-0 h-full w-full object-cover"
                />
                {t.status === 'uploading' && (
                  <div className="bg-cocoa-700/40 absolute inset-0 flex items-end">
                    <div
                      role="progressbar"
                      aria-label={`Uploading photo ${i + 1}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(t.progress * 100)}
                      className="bg-ivory-50/60 h-1 w-full"
                    >
                      <div
                        className="bg-champagne-400 h-full transition-[width]"
                        style={{ width: `${Math.max(4, t.progress * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
                {t.status === 'error' && (
                  <div className="bg-cocoa-700/75 text-ivory-50 absolute inset-0 flex flex-col items-center justify-center gap-1 p-1 text-center text-[10px]">
                    <span title={t.error}>Upload failed</span>
                    <button
                      type="button"
                      onClick={() => void start(t)}
                      className="underline underline-offset-2"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => remove(t)}
                  aria-label={`Remove photo ${i + 1}`}
                  className="bg-ivory-50/90 text-cocoa-600 hover:bg-ivory-50 absolute right-1 top-1 flex size-6 items-center justify-center rounded-full text-xs"
                >
                  ✕
                </button>
              </li>
            ))}
            {tiles.length < REVIEW_PHOTO_MAX_COUNT && (
              <li>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="border-cocoa-200 text-cocoa-400 hover:border-champagne-400 hover:text-cocoa-600 flex size-24 flex-col items-center justify-center gap-1 border border-dashed text-[11px] transition-colors"
                >
                  <span className="text-xl leading-none" aria-hidden>
                    +
                  </span>
                  Add photos
                </button>
              </li>
            )}
          </ul>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            data-testid="review-photo-input"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {errors.photos && (
            <p role="alert" className="text-danger mt-2 text-xs">
              {errors.photos}
            </p>
          )}
          <p className="text-cocoa-300 mt-2 text-[11px] leading-relaxed">
            JPEG, PNG or WebP, up to 5 MB each. Location and other hidden details are removed from
            your photos before they appear with your review.
          </p>
        </div>
      </div>

      <footer className="border-cocoa-100 flex items-center justify-between gap-4 border-t px-6 py-4 sm:px-8">
        <p className="text-cocoa-300 text-[11px]">
          Your review is published straight away. Please keep it honest and respectful.
        </p>
        <Button type="submit" loading={submitting} disabled={submitting || uploading}>
          {existing ? 'Save changes' : 'Submit review'}
        </Button>
      </footer>
    </form>
  );
}
