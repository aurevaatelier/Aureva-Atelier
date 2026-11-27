'use client';

/* eslint-disable @next/next/no-img-element -- admin thumbnails are Cloudinary-sized already */
import { useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import type { HomepageMediaItem, MediaSlot } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { MediaPicker, UploadButton, type Accept, type Call } from './media-library';

export const fieldLabel =
  'tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase';
export const selectClass = 'border-cocoa-100 bg-ivory-50 h-12 w-full border px-3 text-sm';

type Target = 'mediaId' | 'mobileMediaId' | 'posterMediaId';

/** Small labelled area showing what a media reference points at, with its actions. */
function MediaRef({
  label,
  item,
  missing,
  hint,
  children,
}: {
  label: string;
  item: HomepageMediaItem | undefined;
  missing: boolean;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="border-cocoa-100 flex gap-3 border p-3">
      <div className="bg-ivory-300 relative h-16 w-20 shrink-0 overflow-hidden">
        {item && (
          <img
            src={item.thumbnailUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={fieldLabel + ' !mb-1'}>{label}</p>
        <p className="truncate text-xs">
          {item
            ? `${item.fileName} · ${item.kind === 'VIDEO' ? 'video' : 'image'}${item.status !== 'READY' ? ` (${item.status.toLowerCase()})` : ''}`
            : missing
              ? 'Missing from library'
              : (hint ?? 'None')}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">{children}</div>
      </div>
    </div>
  );
}

export function SlotEditor({
  slot,
  onChange,
  media,
  remember,
  call,
  token,
  need,
  allowCatalog,
  products,
  testId,
}: {
  slot: MediaSlot;
  onChange: (s: MediaSlot) => void;
  /** library items by id (for names and thumbnails) */
  media: Map<string, HomepageMediaItem>;
  remember: (item: HomepageMediaItem) => void;
  call: Call;
  token: string;
  /** what the current layout expects here */
  need: 'image' | 'video' | 'any';
  allowCatalog: boolean;
  products: { slug: string; name: string }[];
  testId: string;
}) {
  const [picker, setPicker] = useState<{ target: Target; accept: Accept } | null>(null);
  // Uploads finish seconds later: always apply them to the LATEST slot and parent state, so
  // anything edited meanwhile (alt text, heading, ...) is not overwritten by a stale copy.
  const latest = useRef({ slot, onChange });
  latest.current = { slot, onChange };
  const set = (patch: Partial<MediaSlot>) =>
    latest.current.onChange({ ...latest.current.slot, ...patch });
  const desktop = slot.mediaId ? media.get(slot.mediaId) : undefined;
  const mobile = slot.mobileMediaId ? media.get(slot.mobileMediaId) : undefined;
  const poster = slot.posterMediaId ? media.get(slot.posterMediaId) : undefined;
  const isVideo = desktop?.kind === 'VIDEO' || mobile?.kind === 'VIDEO';
  const mismatch =
    slot.source === 'library' &&
    desktop &&
    need !== 'any' &&
    (desktop.kind === 'VIDEO' ? 'video' : 'image') !== need;

  const use = (target: Target) => (item: HomepageMediaItem) => {
    remember(item);
    set({ [target]: item.id, ...(target === 'mediaId' && { source: 'library' as const }) });
    setPicker(null);
  };

  function setFocal(e: MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    set({
      focalX: Math.round(((e.clientX - r.left) / r.width) * 100),
      focalY: Math.round(((e.clientY - r.top) / r.height) * 100),
    });
  }

  const desktopAccept: Accept = need === 'any' ? 'any' : need;

  return (
    <div className="grid gap-6 lg:grid-cols-[280px_1fr]" data-testid={testId}>
      {/* Preview + focal point */}
      <div>
        <button
          type="button"
          onClick={setFocal}
          disabled={!desktop}
          aria-label="Set focal point: click the most important part of the image"
          className="bg-ivory-300 relative block aspect-[3/4] w-full overflow-hidden disabled:cursor-default"
        >
          {slot.source === 'catalog' ? (
            <span className="text-cocoa-400 absolute inset-0 flex items-center justify-center p-4 text-center text-xs">
              Catalogue photograph of{' '}
              {products.find((p) => p.slug === slot.productSlug)?.name ?? 'the newest product'}
            </span>
          ) : desktop ? (
            <>
              <img
                src={desktop.thumbnailUrl}
                alt={desktop.altText}
                className="absolute inset-0 h-full w-full"
                style={{ objectFit: slot.fit, objectPosition: `${slot.focalX}% ${slot.focalY}%` }}
              />
              <span
                aria-hidden
                className="border-ivory-50 absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow"
                style={{ left: `${slot.focalX}%`, top: `${slot.focalY}%` }}
              />
            </>
          ) : (
            <span className="text-cocoa-400 absolute inset-0 flex items-center justify-center text-xs">
              No media
            </span>
          )}
        </button>
        {desktop && (
          <p className="text-cocoa-400 mt-2 text-[11px]">
            Click the preview to set the focal point (keeps garments in frame when cropped).
          </p>
        )}
      </div>

      <div className="space-y-4">
        {allowCatalog && (
          <fieldset className="flex flex-wrap gap-5 text-sm">
            <legend className={fieldLabel}>Source</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={slot.source === 'catalog'}
                onChange={() => set({ source: 'catalog' })}
                disabled={need === 'video'}
              />
              Catalogue photograph
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={slot.source === 'library'}
                onChange={() => set({ source: 'library' })}
              />
              Uploaded media
            </label>
          </fieldset>
        )}

        {slot.source === 'catalog' ? (
          <label className="block">
            <span className={fieldLabel}>Product</span>
            <select
              className={selectClass}
              value={slot.productSlug ?? ''}
              onChange={(e) => set({ productSlug: e.target.value || null })}
            >
              <option value="">Newest product</option>
              {products.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <MediaRef label="Desktop media" item={desktop} missing={!!slot.mediaId && !desktop}>
              {need !== 'video' && (
                <UploadButton
                  call={call}
                  token={token}
                  accept="image"
                  label={desktop ? 'Replace with image' : 'Upload image'}
                  onUploaded={use('mediaId')}
                />
              )}
              {need !== 'image' && (
                <UploadButton
                  call={call}
                  token={token}
                  accept="video"
                  label={desktop ? 'Replace with video' : 'Upload video'}
                  onUploaded={use('mediaId')}
                />
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPicker({ target: 'mediaId', accept: desktopAccept })}
              >
                Choose from library
              </Button>
              {slot.mediaId && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => set({ mediaId: null })}
                >
                  Remove
                </Button>
              )}
            </MediaRef>
            {mismatch && (
              <p className="text-danger text-xs" role="alert">
                This layout needs {need === 'video' ? 'a video' : 'an image'} here.
              </p>
            )}
            <MediaRef
              label="Mobile media (optional)"
              item={mobile}
              missing={!!slot.mobileMediaId && !mobile}
              hint="Uses the desktop media"
            >
              <UploadButton
                call={call}
                token={token}
                accept="any"
                label="Upload"
                onUploaded={use('mobileMediaId')}
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPicker({ target: 'mobileMediaId', accept: 'any' })}
              >
                Choose
              </Button>
              {slot.mobileMediaId && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => set({ mobileMediaId: null })}
                >
                  Remove
                </Button>
              )}
            </MediaRef>
            {isVideo && (
              <MediaRef
                label="Poster image (optional)"
                item={poster}
                missing={!!slot.posterMediaId && !poster}
                hint="A frame from the video"
              >
                <UploadButton
                  call={call}
                  token={token}
                  accept="image"
                  label="Upload"
                  onUploaded={use('posterMediaId')}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setPicker({ target: 'posterMediaId', accept: 'image' })}
                >
                  Choose
                </Button>
                {slot.posterMediaId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => set({ posterMediaId: null })}
                  >
                    Remove
                  </Button>
                )}
              </MediaRef>
            )}
          </>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Alternative text"
            value={slot.alt}
            maxLength={200}
            onChange={(e) => set({ alt: e.target.value })}
            hint={
              slot.source === 'catalog'
                ? 'Empty: the product photo description'
                : 'Empty: the media library description'
            }
          />
          <Input
            label="Link (optional)"
            value={slot.href ?? ''}
            maxLength={300}
            placeholder="/collections/noor"
            onChange={(e) => set({ href: e.target.value.trim() || null })}
          />
          <label className="block">
            <span className={fieldLabel}>Fit</span>
            <select
              className={selectClass}
              value={slot.fit}
              onChange={(e) => set({ fit: e.target.value as MediaSlot['fit'] })}
            >
              <option value="cover">Fill the frame (crop around focal point)</option>
              <option value="contain">Show the whole image (no cropping)</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            {(['focalX', 'focalY'] as const).map((k) => (
              <label key={k} className="block">
                <span className={fieldLabel}>
                  {k === 'focalX' ? 'Focus ←→' : 'Focus ↑↓'} {slot[k]}%
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={slot[k]}
                  onChange={(e) => set({ [k]: Number(e.target.value) })}
                  className="accent-cocoa-500 w-full"
                />
              </label>
            ))}
          </div>
        </div>
        {isVideo && slot.source === 'library' && (
          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={slot.autoplay}
                onChange={(e) => set({ autoplay: e.target.checked })}
              />
              Autoplay when visible (always muted)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={slot.loop}
                onChange={(e) => set({ loop: e.target.checked })}
              />
              Loop
            </label>
          </div>
        )}
      </div>

      <MediaPicker
        open={!!picker}
        onClose={() => setPicker(null)}
        onPick={use(picker?.target ?? 'mediaId')}
        call={call}
        token={token}
        accept={picker?.accept ?? 'any'}
        title={
          picker?.target === 'posterMediaId'
            ? 'Choose a poster image'
            : picker?.target === 'mobileMediaId'
              ? 'Choose mobile media'
              : 'Choose media'
        }
      />
    </div>
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('block', className)}>
      <span className={fieldLabel}>{label}</span>
      {children}
    </label>
  );
}
