import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { API_URL } from '@/lib/api';

/**
 * Called by the admin dashboard after catalogue changes so customers see them immediately
 * (publishing, prices, stock, collections, homepage content) instead of after the cache window. The caller must be
 * a signed-in admin: the API is asked to vouch for their token.
 */
export async function POST(req: Request) {
  const auth = req.headers.get('authorization');
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const check = await fetch(`${API_URL}/admin/lookups`, {
    headers: { Authorization: auth },
    cache: 'no-store',
  }).catch(() => null);
  if (!check?.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  revalidateTag('catalog');
  // Homepage content (hero, banners, announcements) is shown in the layout of every page.
  revalidateTag('homepage');
  for (const p of ['/', '/shop', '/new-arrivals', '/collections', '/sitemap.xml'])
    revalidatePath(p);
  return NextResponse.json({ revalidated: true });
}
