import { REVIEW_PHOTO_MAX_BYTES } from '@aureva/shared/dist/review-constants';
import type { UploadedReviewPhoto } from '@aureva/shared';
import { API_URL } from './api';
import { clientFetch, getAuth } from './client-api';

export class PhotoUploadError extends Error {}

/** First bytes of a JPEG / PNG / WebP (the server checks again; this is instant feedback). */
async function looksLikePhoto(file: File): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const s = (a: number, z: number) => String.fromCharCode(...b.slice(a, z));
  return (
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    (b[0] === 0x89 && s(1, 4) === 'PNG') ||
    (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP')
  );
}

export async function checkPhoto(file: File): Promise<void> {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    !(await looksLikePhoto(file))
  )
    throw new PhotoUploadError(`"${file.name}" is not a JPEG, PNG or WebP photo.`);
  if (file.size > REVIEW_PHOTO_MAX_BYTES)
    throw new PhotoUploadError(`"${file.name}" is larger than 5 MB.`);
}

function send(
  file: File,
  onProgress: (f: number) => void,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/reviews/photos`);
    const auth = getAuth();
    if (auth) xhr.setRequestHeader('Authorization', `Bearer ${auth.accessToken}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () =>
      reject(new PhotoUploadError('Network error. Check your connection and retry.'));
    const fd = new FormData();
    fd.append('file', file);
    xhr.send(fd);
  });
}

/**
 * Uploads one photo with progress. Location and other metadata are removed on our server before the
 * photo is stored; it is only shown publicly as part of a published review.
 */
export async function uploadReviewPhoto(
  file: File,
  onProgress: (fraction: number) => void,
): Promise<UploadedReviewPhoto> {
  await checkPhoto(file);
  let res = await send(file, onProgress);
  if (res.status === 401) {
    // Access token expired: any authenticated call refreshes it, then retry once.
    await clientFetch('/account/review-preferences').catch(() => undefined);
    res = await send(file, onProgress);
  }
  if (res.status >= 200 && res.status < 300) return res.body as UploadedReviewPhoto;
  const msg = (res.body as { message?: string | string[] } | null)?.message;
  throw new PhotoUploadError(
    (Array.isArray(msg) ? msg.join(', ') : msg) || `Upload failed (${res.status}). Please retry.`,
  );
}

let lastRefresh = 0;

/**
 * After a review is published, edited or deleted: asks the storefront to refresh its cached
 * listings (product cards on the homepage and collections carry ratings). Fire-and-forget, at most
 * once every 10 s from this tab; the product page itself is never cached and updates in place.
 */
export function refreshStorefrontRatings() {
  const auth = getAuth();
  if (!auth || Date.now() - lastRefresh < 10_000) return;
  lastRefresh = Date.now();
  void fetch('/api/revalidate/ratings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.accessToken}` },
    keepalive: true,
  }).catch(() => undefined);
}

export const formatReviewDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
