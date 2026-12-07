'use client';

import type { GuestOrderLinkResult } from '@aureva/shared';
import { clientFetch } from './client-api';

/** Set at sign-in when the server linked guest orders, so My Orders can say so once. */
const LINKED_KEY = 'aureva:linked-orders';

export function rememberLinkedOrders(count: number | undefined): void {
  if (!count || count < 1) return;
  try {
    sessionStorage.setItem(LINKED_KEY, String(count));
  } catch {
    /* storage unavailable: the notice is optional */
  }
}

function takeRememberedLinkedOrders(): number {
  try {
    const n = Number(sessionStorage.getItem(LINKED_KEY) ?? 0);
    sessionStorage.removeItem(LINKED_KEY);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * Asks the server to add guest orders placed with the customer's verified address (the server
 * decides everything from the session; nothing is sent). Never throws: the order list must load
 * even if this fails. Returns how many orders were newly linked, including at the last sign-in.
 */
export function syncGuestOrders(): Promise<number> {
  // Components that mount together (or twice, under React StrictMode) share one request and one
  // answer, so the one-time "linked at sign-in" count is not consumed by a discarded render.
  inflight ??= runSync().finally(() => {
    inflight = null;
  });
  return inflight;
}

let inflight: Promise<number> | null = null;

async function runSync(): Promise<number> {
  const remembered = takeRememberedLinkedOrders();
  try {
    const r = await clientFetch<GuestOrderLinkResult>('/account/orders/link-guest', {
      method: 'POST',
    });
    return remembered + r.linkedOrders;
  } catch {
    return remembered;
  }
}

export const LINKED_NOTICE = 'Your previous orders have been linked to your account.';
