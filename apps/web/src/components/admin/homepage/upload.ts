import {
  HOMEPAGE_IMAGE_MAX_BYTES,
  HOMEPAGE_VIDEO_MAX_BYTES,
  HOMEPAGE_VIDEO_MAX_SECONDS,
  HOMEPAGE_VIDEO_SUGGESTED_SECONDS,
  type HomepageMediaItem,
  type VideoUploadTicket,
} from '@aureva/shared';
import { API_URL } from '@/lib/api';

export type UploadPhase = 'checking' | 'uploading' | 'saving' | 'processing' | 'done';
export interface UploadProgress {
  fileName: string;
  phase: UploadPhase;
  /** 0..1 while uploading */
  fraction: number;
  warning?: string;
}

export class UploadError extends Error {}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** Recognise a file from its first bytes (the server checks again; this is for fast feedback). */
async function sniff(file: File): Promise<'image' | 'video' | null> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    return brand === 'avif' || brand === 'avis' ? 'image' : 'video'; // mp4 / mov (isom, qt  ...)
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video'; // WebM
  return null;
}

function videoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const done = (d: number | null) => {
      URL.revokeObjectURL(url);
      resolve(d);
    };
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => done(null); // e.g. a .mov codec this browser cannot read; the server decides
    window.setTimeout(() => done(null), 8000);
    v.src = url;
  });
}

/** Validates a file before any upload starts. Returns its kind and an optional soft warning. */
export async function checkFile(
  file: File,
  accept: 'image' | 'video' | 'any',
): Promise<{ kind: 'image' | 'video'; warning?: string }> {
  const kind = await sniff(file);
  if (!kind)
    throw new UploadError(
      'Unsupported file. Use JPEG, PNG, WebP or AVIF images, or MP4, WebM or MOV videos.',
    );
  if (accept !== 'any' && kind !== accept)
    throw new UploadError(
      accept === 'image' ? 'Please choose an image file.' : 'Please choose a video file.',
    );
  if (kind === 'image' && file.size > HOMEPAGE_IMAGE_MAX_BYTES)
    throw new UploadError(
      `Images must be ${mb(HOMEPAGE_IMAGE_MAX_BYTES)} or smaller (this one is ${mb(file.size)}).`,
    );
  if (kind === 'video' && file.size > HOMEPAGE_VIDEO_MAX_BYTES)
    throw new UploadError(
      `Videos must be ${mb(HOMEPAGE_VIDEO_MAX_BYTES)} or smaller (this one is ${mb(file.size)}).`,
    );
  if (kind === 'video') {
    const d = await videoDuration(file);
    if (d !== null && d > HOMEPAGE_VIDEO_MAX_SECONDS)
      throw new UploadError(
        `Homepage videos must be ${HOMEPAGE_VIDEO_MAX_SECONDS} seconds or shorter (this one is ${Math.round(d)}s).`,
      );
    const [lo, hi] = HOMEPAGE_VIDEO_SUGGESTED_SECONDS;
    if (d !== null && (d < lo || d > hi))
      return {
        kind,
        warning: `Tip: ${lo}–${hi} second loops work best on the homepage (this one is ${Math.round(d)}s).`,
      };
  }
  return { kind };
}

function xhrUpload(
  url: string,
  form: FormData,
  headers: Record<string, string>,
  onProgress: (f: number) => void,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { message?: string | string[]; error?: { message?: string } } | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not json */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const msg = Array.isArray(body?.message)
        ? body.message.join(', ')
        : (body?.message ?? body?.error?.message);
      reject(new UploadError(msg || `Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () =>
      reject(new UploadError('Network error during upload. Check the connection and try again.'));
    xhr.onabort = () => reject(new UploadError('Upload cancelled.'));
    xhr.send(form);
  });
}

type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Uploads one file to the homepage media library.
 * Images: through the API (which re-checks the real file type) to Cloudinary.
 * Videos: straight from the browser to Cloudinary with a short-lived, server-signed ticket (the API
 * secret never reaches the browser), then the API verifies the stored file before accepting it.
 */
export async function uploadMedia(
  file: File,
  opts: { token: string; call: Call; accept: 'image' | 'video' | 'any'; altText?: string },
  onProgress: (p: UploadProgress) => void,
): Promise<HomepageMediaItem> {
  const report = (phase: UploadPhase, fraction = 0, warning?: string) =>
    onProgress({ fileName: file.name, phase, fraction, warning });
  report('checking');
  const { kind, warning } = await checkFile(file, opts.accept);

  if (kind === 'image') {
    const fd = new FormData();
    fd.append('file', file);
    if (opts.altText) fd.append('altText', opts.altText);
    const item = (await xhrUpload(
      `${API_URL}/admin/homepage/media`,
      fd,
      { Authorization: `Bearer ${opts.token}` },
      (f) => report(f < 1 ? 'uploading' : 'saving', f, warning),
    )) as HomepageMediaItem;
    report('done', 1, warning);
    return item;
  }

  const ticket = await opts.call<VideoUploadTicket>('/admin/homepage/media/video-ticket', {
    method: 'POST',
  });
  const fd = new FormData();
  for (const [k, v] of Object.entries(ticket.fields)) fd.append(k, v);
  fd.append('file', file);
  report('uploading', 0, warning);
  await xhrUpload(ticket.uploadUrl, fd, {}, (f) => report('uploading', f, warning));
  report('saving', 1, warning);
  let item = await opts.call<HomepageMediaItem>('/admin/homepage/media/video', {
    method: 'POST',
    body: JSON.stringify({
      publicId: ticket.fields.public_id,
      fileName: file.name.slice(0, 200),
      altText: opts.altText,
    }),
  });
  // Cloudinary prepares the optimised renditions in the background; wait up to ~3 minutes.
  for (let i = 0; i < 60 && item.status === 'PROCESSING'; i++) {
    report('processing', 1, warning);
    await new Promise((r) => setTimeout(r, 3000));
    item = await opts.call<HomepageMediaItem>(`/admin/homepage/media/${item.id}/refresh`, {
      method: 'POST',
    });
  }
  if (item.status === 'FAILED')
    throw new UploadError('The video could not be processed. Try exporting it as MP4 (H.264).');
  report('done', 1, warning);
  return item;
}

export const formatBytes = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
