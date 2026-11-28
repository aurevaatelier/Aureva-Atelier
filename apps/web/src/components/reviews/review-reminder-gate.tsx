'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import type { ReviewReminderItem } from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { dueReviewReminders, settleReviewReminders } from '@/lib/review-reminders';

// The popup, the review form and the photo uploader are fetched only when there is something to
// show, so the homepage bundle and its first render are unchanged.
const ReviewReminderPopup = dynamic(
  () => import('./review-reminder-popup').then((m) => m.ReviewReminderPopup),
  { ssr: false },
);

/** Waits until the page has loaded and the browser is idle, so the check never competes with it. */
function whenIdle(fn: () => void): () => void {
  let cancelled = false;
  let idle: number | undefined;
  const run = () => {
    if (cancelled) return;
    const ric = window.requestIdleCallback;
    idle = ric ? ric(fn, { timeout: 3000 }) : window.setTimeout(fn, 1200);
  };
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener('load', run);
    if (idle !== undefined) (window.cancelIdleCallback ?? window.clearTimeout)(idle);
  };
}

/**
 * Homepage only: after the page is interactive, asks the API (once per page load) whether the
 * signed-in customer has a delivered piece to review. Guests never trigger a request. Nothing is
 * polled, and nothing re-renders the rest of the page.
 */
export function ReviewReminderGate() {
  const { user, ready } = useAuth();
  const [items, setItems] = useState<ReviewReminderItem[] | null>(null);
  const userId = user?.id;

  useEffect(() => {
    if (!ready || !userId) return;
    let live = true;
    const cancel = whenIdle(() => {
      void dueReviewReminders(userId).then((due) => {
        // Never on top of another dialog (bag drawer, menu) - it will come back on a later visit.
        if (!live || !due.length || document.querySelector('dialog[open]')) return;
        settleReviewReminders(userId);
        setItems(due);
      });
    });
    return () => {
      live = false;
      cancel();
    };
  }, [ready, userId]);

  const done = useCallback(() => setItems(null), []);
  if (!items?.length || !userId) return null;
  return <ReviewReminderPopup items={items} onDone={done} />;
}
