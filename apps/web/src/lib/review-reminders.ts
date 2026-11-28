import type { ReviewReminderItem } from '@aureva/shared';
import { clientFetch } from './client-api';

/*
 * Homepage review reminders. Kept tiny and dependency-free: it is part of the homepage bundle,
 * while the popup itself (and the review form with photo uploads) is loaded only when needed.
 */

let inflight: { userId: string; promise: Promise<ReviewReminderItem[]> } | null = null;

/**
 * Due reminders for the signed-in customer. One request per customer per page load: repeated
 * homepage visits within the tab, React strict-mode double effects and re-renders all share it.
 * The server applies every rule (ownership, delivery, cooldown, limits), so a stale answer can
 * at worst show nothing.
 */
export function dueReviewReminders(userId: string): Promise<ReviewReminderItem[]> {
  if (inflight?.userId !== userId) {
    inflight = {
      userId,
      promise: clientFetch<ReviewReminderItem[]>('/account/review-reminders').catch(() => []),
    };
  }
  return inflight.promise;
}

/** Called after the popup was shown/dismissed/completed, so returning home does not re-open it. */
export function settleReviewReminders(userId: string) {
  inflight = { userId, promise: Promise.resolve([]) };
}

export const markReminderShown = (id: string) =>
  clientFetch(`/account/review-reminders/${encodeURIComponent(id)}/shown`, {
    method: 'POST',
  }).catch(() => undefined);

export const dismissReminders = (ids: string[]) =>
  ids.length
    ? clientFetch('/account/review-reminders/dismiss', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }).catch(() => undefined)
    : Promise.resolve(undefined);
