import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { API_URL } from '@/lib/api';

/** At most one storefront refresh per this many ms per server instance, however many reviews. */
const MIN_INTERVAL_MS = 10_000;
let last = 0;

/**
 * Called after a customer publishes, edits or deletes a review, so cached listings (homepage
 * product cards, collections) show the new rating at once instead of after the 60 s cache window.
 * Product pages and the review section are never cached. The caller must be a signed-in customer
 * (the API vouches for the token), and refreshes are throttled so this cannot be used to keep the
 * cache cold.
 */
export async function POST(req: Request) {
  const auth = req.headers.get('authorization');
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const check = await fetch(`${API_URL}/account/review-preferences`, {
    headers: { Authorization: auth },
    cache: 'no-store',
  }).catch(() => null);
  if (!check?.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const now = Date.now();
  if (now - last < MIN_INTERVAL_MS) return NextResponse.json({ revalidated: false });
  last = now;
  revalidateTag('catalog');
  revalidatePath('/');
  return NextResponse.json({ revalidated: true });
}
