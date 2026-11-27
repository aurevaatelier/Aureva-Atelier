'use client';

/* eslint-disable @next/next/no-img-element -- admin thumbnails are Cloudinary-sized already */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  HOMEPAGE_IMAGE_TYPES,
  HOMEPAGE_VIDEO_RENDITIONS,
  HOMEPAGE_VIDEO_TYPES,
  type HomepageMediaItem,
} from '@aureva/shared';
import { apiMessage } from '@/components/admin/orders/admin-session';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Overlay } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { formatBytes, uploadMedia, type UploadProgress } from './upload';

export type Call = <T>(path: string, init?: RequestInit) => Promise<T>;
export type Accept = 'image' | 'video' | 'any';

const ACCEPT_ATTR: Record<Accept, string> = {
  image: HOMEPAGE_IMAGE_TYPES.join(','),
  video: [...HOMEPAGE_VIDEO_TYPES, '.mov'].join(','),
  any: [...HOMEPAGE_IMAGE_TYPES, ...HOMEPAGE_VIDEO_TYPES, '.mov'].join(','),
};

const PHASE_LABEL: Record<UploadProgress['phase'], string> = {
  checking: 'Checking file…',
  uploading: 'Uploading',
  saving: 'Verifying and saving…',
  processing: 'Processing video for the web…',
  done: 'Done',
};

export function UploadStatus({ p }: { p: UploadProgress }) {
  const pct = Math.round(p.fraction * 100);
  return (
    <div
      className="border-cocoa-100 bg-ivory-50 border p-3 text-xs"
      role="status"
      aria-live="polite"
    >
      <div className="flex justify-between gap-3">
        <span className="truncate">{p.fileName}</span>
        <span className="text-cocoa-400 shrink-0">
          {PHASE_LABEL[p.phase]}
          {p.phase === 'uploading' && ` ${pct}%`}
        </span>
      </div>
      <div
        className="bg-ivory-300 mt-2 h-1 overflow-hidden"
        role="progressbar"
        aria-label={`Upload progress for ${p.fileName}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p.phase === 'uploading' ? pct : p.phase === 'checking' ? 0 : 100}
      >
        <div
          className={cn(
            'bg-champagne-400 h-full transition-[width]',
            p.phase === 'processing' && 'animate-pulse',
          )}
          style={{ width: `${p.phase === 'checking' ? 2 : p.phase === 'uploading' ? pct : 100}%` }}
        />
      </div>
      {p.warning && <p className="text-cocoa-400 mt-2">{p.warning}</p>}
    </div>
  );
}

/** Upload button + progress. Calls onUploaded with the new library item. */
export function UploadButton({
  call,
  token,
  accept,
  label,
  onUploaded,
  size = 'sm',
  variant = 'secondary',
}: {
  call: Call;
  token: string;
  accept: Accept;
  label: string;
  onUploaded: (item: HomepageMediaItem) => void;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const item = await uploadMedia(file, { token, call, accept }, setProgress);
      toast.success(item.kind === 'VIDEO' ? 'Video uploaded' : 'Image uploaded', item.fileName);
      onUploaded(item);
    } catch (err) {
      toast.error('Upload failed', apiMessage(err, 'Please try again.'));
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={input}
        type="file"
        accept={ACCEPT_ATTR[accept]}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={onFile}
        data-testid={`upload-input-${label.toLowerCase().replace(/\s+/g, '-')}`}
      />
      <Button
        type="button"
        size={size}
        variant={variant}
        loading={!!progress}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      {progress && <UploadStatus p={progress} />}
    </div>
  );
}

export function MediaThumb({ item, className }: { item: HomepageMediaItem; className?: string }) {
  return (
    <div className={cn('bg-ivory-300 relative aspect-[4/3] overflow-hidden', className)}>
      <img
        src={item.thumbnailUrl}
        alt={item.altText || item.fileName}
        loading="lazy"
        className="absolute inset-0 h-full w-full object-cover"
      />
      {item.kind === 'VIDEO' && (
        <span className="bg-cocoa-700/80 text-ivory-50 absolute left-2 top-2 px-1.5 py-0.5 text-[10px] uppercase tracking-wider">
          Video{item.durationSec ? ` · ${Math.round(item.durationSec)}s` : ''}
        </span>
      )}
      {item.status !== 'READY' && (
        <span className="bg-champagne-100 text-cocoa-700 absolute bottom-2 left-2 px-1.5 py-0.5 text-[10px] uppercase tracking-wider">
          {item.status === 'PROCESSING' ? 'Processing' : 'Failed'}
        </span>
      )}
    </div>
  );
}

function UsageBadge({ item }: { item: HomepageMediaItem }) {
  const { published, draft } = item.usage;
  const label = published ? 'Live' : draft ? 'In draft' : 'Unused';
  return (
    <span
      className={cn(
        'px-1.5 py-0.5 text-[10px] uppercase tracking-wider',
        published
          ? 'bg-cocoa-600 text-ivory-50'
          : draft
            ? 'bg-champagne-200 text-cocoa-700'
            : 'bg-ivory-300 text-cocoa-400',
      )}
    >
      {label}
    </span>
  );
}

/** Loads the library with search and filters. */
export function useMediaLibrary(call: Call, kind?: 'IMAGE' | 'VIDEO') {
  const [items, setItems] = useState<HomepageMediaItem[] | null>(null);
  const [q, setQ] = useState('');
  const [k, setK] = useState<'' | 'IMAGE' | 'VIDEO'>(kind ?? '');
  const [usage, setUsage] = useState<'' | 'used' | 'unused'>('');
  const reload = useCallback(async () => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (k) qs.set('kind', k);
    if (usage) qs.set('usage', usage);
    const res = await call<{ items: HomepageMediaItem[] }>(`/admin/homepage/media?${qs}`);
    setItems(res.items);
  }, [call, q, k, usage]);
  useEffect(() => {
    const t = window.setTimeout(() => void reload().catch(() => setItems([])), 200);
    return () => window.clearTimeout(t);
  }, [reload]);
  return { items, reload, q, setQ, k, setK, usage, setUsage };
}

function Filters({
  lib,
  lockKind,
}: {
  lib: ReturnType<typeof useMediaLibrary>;
  lockKind?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-64">
        <Input
          label="Search"
          value={lib.q}
          onChange={(e) => lib.setQ(e.target.value)}
          placeholder="File name or alt text"
        />
      </div>
      {!lockKind && (
        <label className="block">
          <span className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">
            Type
          </span>
          <select
            value={lib.k}
            onChange={(e) => lib.setK(e.target.value as typeof lib.k)}
            className="border-cocoa-100 bg-ivory-50 h-12 border px-3 text-sm"
          >
            <option value="">All media</option>
            <option value="IMAGE">Images</option>
            <option value="VIDEO">Videos</option>
          </select>
        </label>
      )}
      <label className="block">
        <span className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">
          Usage
        </span>
        <select
          value={lib.usage}
          onChange={(e) => lib.setUsage(e.target.value as typeof lib.usage)}
          className="border-cocoa-100 bg-ivory-50 h-12 border px-3 text-sm"
        >
          <option value="">Any</option>
          <option value="used">In use</option>
          <option value="unused">Unused</option>
        </select>
      </label>
    </div>
  );
}

function MediaPreview({ item }: { item: HomepageMediaItem }) {
  if (item.kind === 'VIDEO' && item.status === 'READY') {
    const src = item.url
      .replace('/upload/', `/upload/${HOMEPAGE_VIDEO_RENDITIONS.desktop}/`)
      .replace(/\.[a-z0-9]+$/i, '.mp4');
    return (
      <video
        src={src}
        poster={item.thumbnailUrl}
        controls
        muted
        playsInline
        className="bg-cocoa-700 max-h-[60vh] w-full"
        data-testid="media-preview-video"
      />
    );
  }
  return (
    <img
      src={item.url.replace('/upload/', '/upload/c_limit,f_auto,q_auto,w_1400/')}
      alt={item.altText || item.fileName}
      className="bg-ivory-300 max-h-[60vh] w-full object-contain"
    />
  );
}

/** Full media library panel: browse, preview, describe, delete (refused while in use). */
export function MediaLibraryPanel({ call, token }: { call: Call; token: string }) {
  const toast = useToast();
  const lib = useMediaLibrary(call);
  const [open, setOpen] = useState<HomepageMediaItem | null>(null);
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);

  async function saveAlt() {
    if (!open) return;
    setBusy(true);
    try {
      const item = await call<HomepageMediaItem>(`/admin/homepage/media/${open.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ altText: alt }),
      });
      setOpen(item);
      toast.success('Alt text saved');
      await lib.reload();
    } catch (e) {
      toast.error('Could not save', apiMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!open || !window.confirm(`Remove "${open.fileName}" from the media library?`)) return;
    setBusy(true);
    try {
      await call(`/admin/homepage/media/${open.id}`, { method: 'DELETE' });
      toast.success('Removed from the library');
      setOpen(null);
      await lib.reload();
    } catch (e) {
      toast.error('Cannot delete', apiMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Filters lib={lib} />
        <UploadButton
          call={call}
          token={token}
          accept="any"
          label="Upload media"
          variant="primary"
          size="md"
          onUploaded={() => void lib.reload()}
        />
      </div>
      <p className="text-cocoa-400 mt-3 text-xs">
        JPEG, PNG, WebP or AVIF images up to 10 MB · MP4, WebM or MOV videos up to 50 MB and 60 s
        (5–30 s loops work best). Product photographs are not stored here and are never affected.
      </p>
      {lib.items === null ? (
        <p className="text-cocoa-300 mt-8 text-sm">Loading…</p>
      ) : lib.items.length === 0 ? (
        <p className="text-cocoa-400 mt-8 text-sm">
          No media yet. Upload an image or a video to get started.
        </p>
      ) : (
        <ul
          className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
          data-testid="media-grid"
        >
          {lib.items.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => {
                  setOpen(m);
                  setAlt(m.altText);
                }}
                className="border-cocoa-100 hover:border-champagne-400 block w-full border text-left transition-colors"
                aria-label={`Open ${m.fileName}`}
              >
                <MediaThumb item={m} />
                <div className="space-y-1 p-3 text-xs">
                  <p className="truncate font-medium">{m.fileName}</p>
                  <p className="text-cocoa-400">
                    {m.kind === 'VIDEO' ? 'Video' : 'Image'} · {m.format.toUpperCase()} ·{' '}
                    {formatBytes(m.bytes)}
                  </p>
                  <p className="text-cocoa-400">
                    {m.width && m.height ? `${m.width}×${m.height}` : '—'}
                    {m.durationSec ? ` · ${m.durationSec.toFixed(1)}s` : ''}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-cocoa-300">
                      {new Date(m.createdAt).toLocaleDateString('en-IN')}
                    </span>
                    <UsageBadge item={m} />
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Overlay
        open={!!open}
        onClose={() => setOpen(null)}
        label="Media details"
        className="m-auto w-full max-w-3xl"
      >
        {open && (
          <div className="bg-ivory-50 shadow-lift">
            <header className="border-cocoa-100 flex items-start justify-between gap-6 border-b px-8 pb-5 pt-7">
              <h2 className="truncate text-2xl">{open.fileName}</h2>
              <Button variant="ghost" size="sm" onClick={() => setOpen(null)}>
                Close
              </Button>
            </header>
            <div className="space-y-5 px-8 py-6 text-sm">
              <MediaPreview item={open} />
              <dl className="text-cocoa-400 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div>
                  <dt className="eyebrow">Type</dt>
                  <dd>
                    {open.kind === 'VIDEO' ? 'Video' : 'Image'} ({open.format})
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Size</dt>
                  <dd>{formatBytes(open.bytes)}</dd>
                </div>
                <div>
                  <dt className="eyebrow">Dimensions</dt>
                  <dd>
                    {open.width}×{open.height}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Usage</dt>
                  <dd>
                    <UsageBadge item={open} />
                  </dd>
                </div>
              </dl>
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <Input
                    label="Alternative text"
                    value={alt}
                    maxLength={200}
                    onChange={(e) => setAlt(e.target.value)}
                    hint="Describe the garment for screen-reader users."
                  />
                </div>
                <Button size="md" variant="secondary" onClick={saveAlt} loading={busy}>
                  Save
                </Button>
              </div>
            </div>
            <footer className="border-cocoa-100 flex items-center justify-between gap-3 border-t px-8 py-5">
              <p className="text-cocoa-400 text-xs">
                {open.usage.published || open.usage.draft
                  ? 'In use: replace it on the homepage before deleting.'
                  : 'Not used on the homepage.'}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={remove}
                disabled={busy || open.usage.published || open.usage.draft}
              >
                Delete
              </Button>
            </footer>
          </div>
        )}
      </Overlay>
    </div>
  );
}

/** Dialog for choosing (or uploading) media for a slot. */
export function MediaPicker({
  open,
  onClose,
  onPick,
  call,
  token,
  accept,
  title,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (item: HomepageMediaItem) => void;
  call: Call;
  token: string;
  accept: Accept;
  title: string;
}) {
  return (
    <Overlay open={open} onClose={onClose} label={title} className="m-auto w-full max-w-4xl">
      {open && <PickerBody {...{ onClose, onPick, call, token, accept, title }} />}
    </Overlay>
  );
}

function PickerBody({
  onClose,
  onPick,
  call,
  token,
  accept,
  title,
}: {
  onClose: () => void;
  onPick: (item: HomepageMediaItem) => void;
  call: Call;
  token: string;
  accept: Accept;
  title: string;
}) {
  const lib = useMediaLibrary(
    call,
    accept === 'image' ? 'IMAGE' : accept === 'video' ? 'VIDEO' : undefined,
  );
  return (
    <div className="bg-ivory-50 shadow-lift">
      <header className="border-cocoa-100 flex items-start justify-between gap-6 border-b px-8 pb-5 pt-7">
        <h2 className="text-2xl">{title}</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </header>
      <div className="max-h-[70vh] overflow-y-auto px-8 py-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <Filters lib={lib} lockKind={accept !== 'any'} />
          <UploadButton
            call={call}
            token={token}
            accept={accept}
            label={
              accept === 'video'
                ? 'Upload video'
                : accept === 'image'
                  ? 'Upload image'
                  : 'Upload media'
            }
            onUploaded={onPick}
          />
        </div>
        {lib.items === null ? (
          <p className="text-cocoa-300 mt-6 text-sm">Loading…</p>
        ) : lib.items.length === 0 ? (
          <p className="text-cocoa-400 mt-6 text-sm">Nothing here yet. Upload a file to use it.</p>
        ) : (
          <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {lib.items.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  disabled={m.status === 'FAILED'}
                  onClick={() => onPick(m)}
                  className="border-cocoa-100 hover:border-champagne-400 block w-full border text-left disabled:opacity-50"
                  aria-label={`Use ${m.fileName}`}
                >
                  <MediaThumb item={m} />
                  <p className="truncate p-2 text-xs">{m.fileName}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
