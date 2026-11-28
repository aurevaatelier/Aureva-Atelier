'use client';

import Image from 'next/image';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReviewReminderItem } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { dismissReminders, markReminderShown } from '@/lib/review-reminders';
import { formatReviewDate } from '@/lib/reviews';
import { ReviewFormBody } from './review-form';
import { StarInput } from './stars';

type Step = 'prompt' | 'form' | 'thanks';

const EXIT_MS = 260;
const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * "Your order has arrived!" - one delivered piece at a time, in a single dialog (centred on
 * desktop, a bottom sheet on phones). The review form opens inside the same sheet, so there are
 * never two overlapping popups. Loaded on demand: none of this is in the homepage bundle.
 */
export function ReviewReminderPopup({
  items,
  onDone,
}: {
  items: ReviewReminderItem[];
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<Step>('prompt');
  const [rating, setRating] = useState(0);
  const [entered, setEntered] = useState(false);
  const closing = useRef(false);
  const counted = useRef(new Set<string>());
  const item = items[index]!;
  const hasNext = index < items.length - 1;

  // Open, then animate in on the next frame.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prev;
    };
  }, []);

  // Each product counts as "shown" once, when its prompt appears.
  useEffect(() => {
    if (step !== 'prompt' || counted.current.has(item.id)) return;
    counted.current.add(item.id);
    void markReminderShown(item.id);
  }, [item.id, step]);

  const close = useCallback(
    (dismissRemaining: boolean) => {
      if (closing.current) return;
      closing.current = true;
      // "Maybe later" / close: this product and the ones not offered yet wait 72 hours.
      if (dismissRemaining) void dismissReminders(items.slice(index).map((i) => i.id));
      setEntered(false);
      window.setTimeout(
        () => {
          ref.current?.close();
          onDone();
        },
        reducedMotion() ? 0 : EXIT_MS,
      );
    },
    [index, items, onDone],
  );

  function next() {
    setIndex((i) => i + 1);
    setRating(0);
    setStep('prompt');
    ref.current?.querySelector<HTMLElement>('[data-sheet]')?.scrollTo({ top: 0 });
  }

  const purchased = [item.color && `Colour: ${item.color}`, item.size && `Size: ${item.size}`]
    .filter(Boolean)
    .join(' · ');

  return (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      data-testid="review-reminder"
      // Esc: same as the close icon.
      onCancel={(e) => {
        e.preventDefault();
        if (step === 'form') setStep('prompt');
        else close(step !== 'thanks' || hasNext);
      }}
      className="m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-transparent"
    >
      <div
        className={cn(
          'bg-cocoa-900/45 flex h-full w-full items-end justify-center transition-opacity duration-300 sm:items-center sm:p-6',
          entered ? 'opacity-100' : 'opacity-0',
        )}
        onClick={(e) => {
          // Backdrop click: like "Maybe later" (but never while writing).
          if (e.target === e.currentTarget && step !== 'form') close(step !== 'thanks' || hasNext);
        }}
      >
        <div
          data-sheet
          className={cn(
            'bg-ivory-50 shadow-lift relative w-full overflow-y-auto rounded-t-2xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] sm:rounded-none',
            step === 'form'
              ? 'h-[92dvh] sm:h-auto sm:max-h-[92vh] sm:max-w-2xl'
              : 'max-h-[92dvh] sm:max-w-md',
            entered
              ? 'translate-y-0 opacity-100 sm:scale-100'
              : 'translate-y-full opacity-0 sm:translate-y-3 sm:scale-[0.98]',
          )}
        >
          {step === 'form' ? (
            <ReviewFormBody
              key={item.id}
              target={{
                productId: item.productId,
                productName: item.productName,
                imageUrl: item.imageUrl,
                color: item.color,
                size: item.size,
              }}
              initialRating={rating || undefined}
              quiet
              onClose={() => setStep('prompt')}
              onSaved={() => setStep('thanks')}
            />
          ) : (
            <>
              <span
                aria-hidden
                className="bg-cocoa-200 mx-auto mt-3 block h-1 w-10 rounded-full sm:hidden"
              />
              <button
                type="button"
                onClick={() => close(step !== 'thanks' || hasNext)}
                aria-label="Close"
                className="text-cocoa-300 hover:text-cocoa-600 absolute right-3 top-3 p-2"
              >
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
                  <path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="1.25" />
                </svg>
              </button>

              {step === 'prompt' ? (
                <div className="px-6 pb-7 pt-6 sm:px-9 sm:pb-9 sm:pt-10">
                  {items.length > 1 && (
                    <p
                      className="tracking-luxe text-cocoa-400 text-[11px] uppercase"
                      data-testid="reminder-progress"
                    >
                      {index + 1} of {items.length} pieces
                    </p>
                  )}
                  <h2 id={headingId} className="mt-2 text-3xl leading-tight sm:text-4xl">
                    Your order has arrived!
                  </h2>
                  <p className="text-cocoa-400 mt-2 text-sm">
                    We hope you love your new Aureva piece.
                  </p>

                  <div className="border-cocoa-100 mt-6 flex gap-4 border-y py-5">
                    <div className="bg-ivory-300 relative h-32 w-24 shrink-0 overflow-hidden">
                      {item.imageUrl && (
                        <Image
                          src={item.imageUrl}
                          alt={item.productName}
                          fill
                          sizes="96px"
                          className="object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 text-sm">
                      <p className="font-display text-xl leading-snug">{item.productName}</p>
                      {purchased && <p className="text-cocoa-400 mt-1 text-xs">{purchased}</p>}
                      <p className="text-champagne-700 mt-3 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.16em]">
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
                          <path
                            d="M2.5 6.2l2.2 2.2 4.8-5"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          />
                        </svg>
                        Delivered
                      </p>
                      <p className="text-cocoa-400 mt-1 text-xs">
                        <time dateTime={item.deliveredAt}>
                          {formatReviewDate(item.deliveredAt)}
                        </time>
                      </p>
                    </div>
                  </div>

                  <p className="tracking-luxe text-cocoa-400 mb-2 mt-6 text-[11px] font-medium uppercase">
                    How would you rate it?
                  </p>
                  <StarInput value={rating} onChange={setRating} />

                  <div className="mt-7 flex flex-col gap-2 sm:flex-row-reverse">
                    <Button className="sm:flex-1" onClick={() => setStep('form')}>
                      Write a Review
                    </Button>
                    <Button variant="ghost" className="sm:flex-1" onClick={() => close(true)}>
                      Maybe Later
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="px-6 pb-8 pt-10 text-center sm:px-9" role="status">
                  <span
                    aria-hidden
                    className="bg-champagne-50 text-champagne-600 mx-auto flex size-14 items-center justify-center rounded-full"
                  >
                    <svg width="24" height="24" viewBox="0 0 12 12" fill="none">
                      <path d="M2.5 6.2l2.2 2.2 4.8-5" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                  </span>
                  <h2 id={headingId} className="mt-5 text-3xl">
                    Thank you for your review!
                  </h2>
                  <p className="text-cocoa-400 mt-2 text-sm">
                    Your review has been published successfully.
                  </p>
                  <div className="mt-7 flex flex-col gap-2">
                    {hasNext ? (
                      <>
                        <Button onClick={next}>
                          Review the next piece ({index + 2} of {items.length})
                        </Button>
                        <Button variant="ghost" onClick={() => close(true)}>
                          Maybe Later
                        </Button>
                      </>
                    ) : (
                      <Button onClick={() => close(false)}>Continue shopping</Button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
