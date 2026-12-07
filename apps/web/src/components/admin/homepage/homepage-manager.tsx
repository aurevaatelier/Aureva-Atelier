'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  FREE_SHIPPING_TOKEN,
  HERO_LAYOUTS,
  HERO_LAYOUT_LABELS,
  HERO_LAYOUT_SLOTS,
  SECTION_LABELS,
  emptySlot,
  isSafeHref,
  type BannerSection,
  type HomepageAdminState,
  type HomepageBanner,
  type HomepageContent,
  type HomepageCta,
  type HomepageMediaItem,
} from '@aureva/shared';
import { AdminGate, apiMessage } from '@/components/admin/orders/admin-session';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { MediaLibraryPanel, type Call } from './media-library';
import { Field, SlotEditor, fieldLabel, selectClass } from './slot-editor';

type Editable = Pick<HomepageContent, 'hero' | 'announcements' | 'collections'>;
type Key = keyof Editable;
type Panel =
  'hero' | 'banners' | 'announcements' | 'collections' | 'sections' | 'media' | 'publish';

const PANELS: [Panel, string][] = [
  ['hero', 'Hero section'],
  ['banners', 'Homepage banners'],
  ['announcements', 'Announcement bar'],
  ['collections', 'Featured collections'],
  ['sections', 'Homepage sections'],
  ['media', 'Media library'],
  ['publish', 'Preview & publish'],
];

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

export function HomepageManagerPage() {
  return (
    <AdminGate title="Homepage Management" requires="homepage.read">{(call, token) => <Manager call={call} token={token} />}</AdminGate>
  );
}

function Manager({ call, token }: { call: Call; token: string }) {
  const toast = useToast();
  const [panel, setPanel] = useState<Panel>('hero');
  const [state, setState] = useState<HomepageAdminState | null>(null);
  const [local, setLocal] = useState<Editable | null>(null);
  const [dirty, setDirty] = useState<Set<Key>>(new Set());
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [media, setMedia] = useState<Map<string, HomepageMediaItem>>(new Map());
  const [busy, setBusy] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);

  /** Adopt a server state, keeping unsaved local edits to other parts of the page. */
  const apply = useCallback((next: HomepageAdminState, keepDirty = true) => {
    setState(next);
    setLocal((prev) => {
      const base: Editable = {
        hero: next.draft.hero,
        announcements: next.draft.announcements,
        collections: next.draft.collections,
      };
      if (!prev || !keepDirty) return base;
      for (const k of dirtyRef.current) (base as Record<Key, unknown>)[k] = prev[k];
      return base;
    });
    if (!keepDirty) setDirty(new Set());
    setPreviewKey((k) => k + 1);
  }, []);

  const loadMedia = useCallback(async () => {
    const res = await call<{ items: HomepageMediaItem[] }>('/admin/homepage/media');
    setMedia(new Map(res.items.map((m) => [m.id, m])));
  }, [call]);

  const reload = useCallback(async () => {
    apply(await call<HomepageAdminState>('/admin/homepage'), false);
    await loadMedia();
  }, [apply, call, loadMedia]);

  useEffect(() => {
    void reload().catch((e) => toast.error('Could not load the homepage', apiMessage(e)));
  }, [reload, toast]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty.size) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const remember = useCallback((item: HomepageMediaItem) => {
    setMedia((m) => new Map(m).set(item.id, item));
  }, []);

  function edit<K extends Key>(key: K, value: Editable[K]) {
    setLocal((l) => (l ? { ...l, [key]: value } : l));
    setDirty((d) => new Set(d).add(key));
  }

  async function run(
    label: string,
    fn: () => Promise<HomepageAdminState | void>,
    success?: string,
  ) {
    setBusy(true);
    try {
      const next = await fn();
      if (next) apply(next);
      if (success) toast.success(success);
      return true;
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 409) {
        toast.error(
          'Someone else changed the homepage',
          'Reloaded the latest draft. Please re-apply your edit.',
        );
        await reload();
      } else toast.error(label, apiMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(): Promise<boolean> {
    if (!state || !local || !dirty.size) return true;
    const body: Record<string, unknown> = { baseVersion: state.draftVersion };
    for (const k of dirty) body[k] = local[k];
    return run(
      'Could not save the draft',
      async () => {
        const next = await call<HomepageAdminState>('/admin/homepage', {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        apply(next, false);
      },
      'Draft saved — customers still see the published homepage',
    );
  }

  async function revalidateStorefront() {
    await fetch('/api/revalidate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }

  async function publish(note: string) {
    if (!(await saveDraft())) return;
    const fresh = await call<HomepageAdminState>('/admin/homepage');
    await run(
      'Not published',
      async () => {
        const next = await call<HomepageAdminState>('/admin/homepage/publish', {
          method: 'POST',
          body: JSON.stringify({ baseVersion: fresh.draftVersion, note: note || undefined }),
        });
        apply(next, false);
        // Refresh the storefront cache before saying so: the message must be true when shown.
        await revalidateStorefront();
      },
      'Published — the homepage is live',
    );
  }

  async function restore(revisionId: string, version: number) {
    if (
      !window.confirm(
        `Make version ${version} live again? The current draft will be replaced by it.`,
      )
    )
      return;
    await run(
      'Could not restore',
      async () => {
        const next = await call<HomepageAdminState>('/admin/homepage/rollback', {
          method: 'POST',
          body: JSON.stringify({ revisionId }),
        });
        apply(next, false);
        await revalidateStorefront();
      },
      `Version ${version} restored and live`,
    );
  }

  async function discard() {
    if (!window.confirm('Discard all draft changes and go back to the live homepage?')) return;
    await run(
      'Could not discard',
      async () => {
        apply(await call<HomepageAdminState>('/admin/homepage/discard', { method: 'POST' }), false);
      },
      'Draft discarded',
    );
  }

  if (!state || !local) {
    return <p className="container-luxe text-cocoa-300 py-24 text-center">Loading homepage…</p>;
  }

  const unsaved = dirty.size > 0;
  const status = unsaved
    ? 'Unsaved changes'
    : state.hasUnpublishedChanges
      ? 'Draft differs from live'
      : 'Draft matches live';

  return (
    <section className="container-luxe py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href="/admin"
            className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 text-[11px] uppercase"
          >
            ← Dashboard
          </Link>
          <p className="text-cocoa-300 mt-1 text-xs" data-testid="homepage-status">
            {state.published ? `Live: version ${state.published.version}` : 'Nothing published yet'}{' '}
            · {status}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            onClick={() => void saveDraft()}
            disabled={!unsaved}
            loading={busy && unsaved}
          >
            Save draft
          </Button>
          <Button onClick={() => setPanel('publish')}>Preview & publish</Button>
        </div>
      </div>

      {!state.cloudinaryConfigured && (
        <p className="border-champagne-300 bg-champagne-50 mt-6 border p-4 text-sm" role="alert">
          Media storage (Cloudinary) is not configured on the API, so uploads are disabled. Text,
          order and visibility can still be managed.
        </p>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Homepage management" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex gap-1 overflow-x-auto lg:flex-col">
            {PANELS.map(([id, label]) => (
              <li key={id}>
                <button
                  type="button"
                  aria-current={panel === id ? 'page' : undefined}
                  onClick={() => setPanel(id)}
                  className={cn(
                    'tracking-luxe w-full whitespace-nowrap border-l-2 px-4 py-3 text-left text-[11px] font-medium uppercase transition-colors',
                    panel === id
                      ? 'border-champagne-400 bg-ivory-100 text-cocoa-700'
                      : 'text-cocoa-300 hover:text-cocoa-600 border-transparent',
                  )}
                >
                  {label}
                  {id === 'publish' && state.publishProblems.length > 0 && (
                    <span className="text-danger ml-2">({state.publishProblems.length})</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-cocoa-100 bg-ivory-50 min-w-0 border p-6 sm:p-8">
          {panel === 'hero' && (
            <HeroPanel
              hero={local.hero}
              onChange={(h) => edit('hero', h)}
              {...{ media, remember, call, token }}
              products={state.options.products}
              threshold={state.freeShippingThreshold}
            />
          )}
          {panel === 'banners' && (
            <BannersPanel state={state} {...{ media, remember, call, token, run }} />
          )}
          {panel === 'announcements' && (
            <AnnouncementsPanel
              items={local.announcements}
              onChange={(a) => edit('announcements', a)}
              threshold={state.freeShippingThreshold}
            />
          )}
          {panel === 'collections' && (
            <CollectionsPanel
              value={local.collections}
              onChange={(c) => edit('collections', c)}
              options={state.options.collections}
            />
          )}
          {panel === 'sections' && <SectionsPanel state={state} call={call} run={run} />}
          {panel === 'media' && <MediaLibraryPanel call={call} token={token} />}
          {panel === 'publish' && (
            <PublishPanel
              state={state}
              unsaved={unsaved}
              busy={busy}
              previewKey={previewKey}
              onSave={saveDraft}
              onPublish={publish}
              onDiscard={discard}
              onRestore={restore}
            />
          )}
        </div>
      </div>
    </section>
  );
}

type Run = (
  label: string,
  fn: () => Promise<HomepageAdminState | void>,
  success?: string,
) => Promise<boolean>;

// ───────────── Hero ─────────────

function CtaFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: HomepageCta | null;
  onChange: (v: HomepageCta | null) => void;
}) {
  const bad = value && value.href && !isSafeHref(value.href);
  return (
    <fieldset className="border-cocoa-100 space-y-3 border p-4">
      <legend className={fieldLabel + ' px-1'}>{label}</legend>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) =>
            onChange(e.target.checked ? { label: 'Shop now', href: '/collections' } : null)
          }
        />
        Show this button
      </label>
      {value && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Label"
            value={value.label}
            maxLength={40}
            onChange={(e) => onChange({ ...value, label: e.target.value })}
          />
          <Input
            label="Destination"
            value={value.href}
            maxLength={300}
            placeholder="/collections/noor"
            onChange={(e) => onChange({ ...value, href: e.target.value.trim() })}
            error={bad ? 'Use a site path starting with "/" or a full https:// address' : undefined}
          />
        </div>
      )}
    </fieldset>
  );
}

function TokenHint({ threshold }: { threshold: string | null }) {
  return (
    <p className="text-cocoa-400 text-xs">
      Shipping offers must use <code className="bg-ivory-300 px-1">{FREE_SHIPPING_TOKEN}</code>: it
      shows the free-shipping amount from checkout settings (
      {threshold ? (
        <>
          currently <strong>{threshold}</strong>
        </>
      ) : (
        'not configured, so such lines are hidden'
      )}
      ).
    </p>
  );
}

function HeroPanel({
  hero,
  onChange,
  media,
  remember,
  call,
  token,
  products,
  threshold,
}: {
  hero: HomepageContent['hero'];
  onChange: (h: HomepageContent['hero']) => void;
  media: Map<string, HomepageMediaItem>;
  remember: (i: HomepageMediaItem) => void;
  call: Call;
  token: string;
  products: { slug: string; name: string }[];
  threshold: string | null;
}) {
  const set = (p: Partial<HomepageContent['hero']>) => onChange({ ...hero, ...p });
  const needs = HERO_LAYOUT_SLOTS[hero.layout];
  return (
    <div className="space-y-8">
      <header>
        <h2 className="text-3xl">Hero section</h2>
        <p className="text-cocoa-400 mt-1 text-sm">
          The first thing customers see. Changes stay in the draft until you publish.
        </p>
      </header>

      <fieldset>
        <legend className={fieldLabel}>Layout</legend>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {HERO_LAYOUTS.map((l) => (
            <label
              key={l}
              className={cn(
                'flex cursor-pointer items-center gap-3 border p-3 text-sm',
                hero.layout === l ? 'border-champagne-400 bg-ivory-100' : 'border-cocoa-100',
              )}
            >
              <input
                type="radio"
                name="hero-layout"
                checked={hero.layout === l}
                onChange={() => set({ layout: l })}
              />
              {HERO_LAYOUT_LABELS[l]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-8">
        {needs.map((need, i) => (
          <div key={i}>
            <h3 className="mb-4 text-xl">
              Media {i + 1} <span className="text-cocoa-400 text-sm">({need})</span>
            </h3>
            <SlotEditor
              slot={hero.slots[i]!}
              onChange={(s) => {
                const slots = [...hero.slots] as HomepageContent['hero']['slots'];
                slots[i] = s;
                set({ slots });
              }}
              need={need}
              allowCatalog
              testId={`hero-slot-${i + 1}`}
              {...{ media, remember, call, token, products }}
            />
          </div>
        ))}
      </div>

      <div className="space-y-4">
        <h3 className="text-xl">Text</h3>
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={hero.showText}
              onChange={(e) => set({ showText: e.target.checked })}
            />
            Show text over / beside the media
          </label>
          <label className="flex items-center gap-2">
            Alignment
            <select
              className="border-cocoa-100 bg-ivory-50 h-9 border px-2"
              value={hero.textAlign}
              onChange={(e) => set({ textAlign: e.target.value as 'left' | 'center' })}
            >
              <option value="left">Left</option>
              <option value="center">Centre</option>
            </select>
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Small heading (eyebrow)"
            value={hero.eyebrow}
            maxLength={60}
            onChange={(e) => set({ eyebrow: e.target.value })}
          />
          <Input
            label="Main heading"
            value={hero.heading}
            maxLength={120}
            onChange={(e) => set({ heading: e.target.value })}
            error={hero.heading.trim() ? undefined : 'Required'}
          />
          <Input
            label="Highlighted words (italic, gold)"
            value={hero.headingHighlight}
            maxLength={80}
            onChange={(e) => set({ headingHighlight: e.target.value })}
          />
        </div>
        <Field label="Description">
          <textarea
            value={hero.description}
            maxLength={400}
            rows={3}
            onChange={(e) => set({ description: e.target.value })}
            className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
          />
        </Field>
        <div className="grid gap-4 lg:grid-cols-2">
          <CtaFields
            label="Primary button"
            value={hero.primaryCta}
            onChange={(primaryCta) => set({ primaryCta })}
          />
          <CtaFields
            label="Secondary link"
            value={hero.secondaryCta}
            onChange={(secondaryCta) => set({ secondaryCta })}
          />
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xl">Highlights under the hero</h3>
        <TokenHint threshold={threshold} />
        {hero.highlights.map((h, i) => (
          <div key={h.id} className="flex items-end gap-3">
            <div className="flex-1">
              <Input
                label={`Highlight ${i + 1}`}
                value={h.text}
                maxLength={80}
                onChange={(e) =>
                  set({
                    highlights: hero.highlights.map((x) =>
                      x.id === h.id ? { ...x, text: e.target.value } : x,
                    ),
                  })
                }
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => set({ highlights: hero.highlights.filter((x) => x.id !== h.id) })}
            >
              Remove
            </Button>
          </div>
        ))}
        {hero.highlights.length < 4 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              set({ highlights: [...hero.highlights, { id: uid('hl'), text: 'New highlight' }] })
            }
          >
            Add highlight
          </Button>
        )}
      </div>
    </div>
  );
}

// ───────────── Banners ─────────────

const newBanner = (): HomepageBanner => ({
  title: 'New banner',
  layout: 'full',
  mediaPosition: 'left',
  media: emptySlot(),
  heading: '',
  description: '',
  cta: null,
  textAlign: 'left',
});

function BannersPanel({
  state,
  media,
  remember,
  call,
  token,
  run,
}: {
  state: HomepageAdminState;
  media: Map<string, HomepageMediaItem>;
  remember: (i: HomepageMediaItem) => void;
  call: Call;
  token: string;
  run: Run;
}) {
  const banners = state.draft.sections.filter((s): s is BannerSection => s.type === 'banner');
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<HomepageBanner | null>(null);
  const current = banners.find((b) => b.id === editing);

  function open(b: BannerSection) {
    setEditing(b.id);
    setForm(b.banner);
  }

  async function add() {
    let created = '';
    await run(
      'Could not add banner',
      async () => {
        const next = await call<HomepageAdminState & { createdId: string }>(
          '/admin/homepage/sections',
          {
            method: 'POST',
            body: JSON.stringify({ banner: newBanner(), enabled: false }),
          },
        );
        created = next.createdId;
        return next;
      },
      'Banner added (hidden until you enable it)',
    );
    if (created) {
      setEditing(created);
      setForm(newBanner());
    }
  }

  async function move(id: string, dir: -1 | 1) {
    const ids = state.draft.sections.map((s) => s.id);
    const bannerIdx = banners.findIndex((b) => b.id === id);
    const other = banners[bannerIdx + dir];
    if (!other) return;
    const a = ids.indexOf(id);
    const b = ids.indexOf(other.id);
    [ids[a], ids[b]] = [ids[b]!, ids[a]!];
    await run('Could not reorder', () =>
      call<HomepageAdminState>('/admin/homepage/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ ids }),
      }),
    );
  }

  const patch = (id: string, body: object, msg?: string) =>
    run(
      'Could not update banner',
      () =>
        call<HomepageAdminState>(`/admin/homepage/sections/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        }),
      msg,
    );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl">Homepage banners</h2>
          <p className="text-cocoa-400 mt-1 text-sm">
            Image or video banners. Place them between sections under “Homepage sections”.
          </p>
        </div>
        <Button onClick={add}>Add banner</Button>
      </header>

      {banners.length === 0 ? (
        <p className="text-cocoa-400 text-sm">No banners yet.</p>
      ) : (
        <ol className="divide-cocoa-100 border-cocoa-100 divide-y border" data-testid="banner-list">
          {banners.map((b, i) => (
            <li key={b.id} className="flex flex-wrap items-center gap-3 p-3">
              <span className="text-cocoa-300 w-6 text-xs">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{b.banner.title}</p>
                <p className="text-cocoa-400 text-xs">
                  {b.banner.layout === 'full' ? 'Full width' : 'Split'} ·{' '}
                  {b.banner.media.mediaId
                    ? media.get(b.banner.media.mediaId)?.kind === 'VIDEO'
                      ? 'Video'
                      : 'Image'
                    : 'No media'}
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <OptimisticToggle
                  checked={b.enabled}
                  label={`${b.banner.title} active`}
                  onToggle={(enabled) =>
                    patch(
                      b.id,
                      { enabled },
                      enabled ? 'Banner enabled in draft' : 'Banner hidden in draft',
                    )
                  }
                />
                Active
              </label>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move ${b.banner.title} up`}
                disabled={i === 0}
                onClick={() => void move(b.id, -1)}
              >
                ↑
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move ${b.banner.title} down`}
                disabled={i === banners.length - 1}
                onClick={() => void move(b.id, 1)}
              >
                ↓
              </Button>
              <Button size="sm" variant="secondary" onClick={() => open(b)}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void run(
                    'Could not duplicate',
                    () =>
                      call<HomepageAdminState>('/admin/homepage/sections', {
                        method: 'POST',
                        body: JSON.stringify({ duplicateOf: b.id }),
                      }),
                    'Banner duplicated (hidden)',
                  )
                }
              >
                Duplicate
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Delete banner “${b.banner.title}” from the draft? Its media stays in the library.`,
                    )
                  )
                    return;
                  if (editing === b.id) setEditing(null);
                  void run(
                    'Could not delete',
                    () =>
                      call<HomepageAdminState>(`/admin/homepage/sections/${b.id}`, {
                        method: 'DELETE',
                      }),
                    'Banner deleted from draft',
                  );
                }}
              >
                Delete
              </Button>
            </li>
          ))}
        </ol>
      )}

      {current && form && (
        <div className="border-champagne-300 space-y-5 border p-5" data-testid="banner-editor">
          <h3 className="text-2xl">Edit “{current.banner.title}”</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Banner title (admin only)"
              value={form.title}
              maxLength={80}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
            <Field label="Layout">
              <select
                className={selectClass}
                value={form.layout}
                onChange={(e) =>
                  setForm({ ...form, layout: e.target.value as HomepageBanner['layout'] })
                }
              >
                <option value="full">Full-width media with text over it</option>
                <option value="split">Split: media beside text</option>
              </select>
            </Field>
            {form.layout === 'split' && (
              <Field label="Media position">
                <select
                  className={selectClass}
                  value={form.mediaPosition}
                  onChange={(e) =>
                    setForm({ ...form, mediaPosition: e.target.value as 'left' | 'right' })
                  }
                >
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </Field>
            )}
            <Field label="Text alignment">
              <select
                className={selectClass}
                value={form.textAlign}
                onChange={(e) =>
                  setForm({ ...form, textAlign: e.target.value as 'left' | 'center' })
                }
              >
                <option value="left">Left</option>
                <option value="center">Centre</option>
              </select>
            </Field>
          </div>
          <SlotEditor
            slot={form.media}
            onChange={(m) => setForm({ ...form, media: m })}
            need="any"
            allowCatalog={false}
            products={[]}
            testId="banner-media"
            {...{ media, remember, call, token }}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Heading"
              value={form.heading}
              maxLength={120}
              onChange={(e) => setForm({ ...form, heading: e.target.value })}
            />
          </div>
          <Field label="Description">
            <textarea
              value={form.description}
              maxLength={400}
              rows={3}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
            />
          </Field>
          <CtaFields
            label="Button"
            value={form.cta}
            onChange={(cta) => setForm({ ...form, cta })}
          />
          <div className="flex gap-3">
            <Button
              onClick={() => void patch(current.id, { banner: form }, 'Banner saved to draft')}
            >
              Save banner
            </Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ───────────── Announcements ─────────────

function AnnouncementsPanel({
  items,
  onChange,
  threshold,
}: {
  items: HomepageContent['announcements'];
  onChange: (a: HomepageContent['announcements']) => void;
  threshold: string | null;
}) {
  const update = (id: string, p: Partial<HomepageContent['announcements'][number]>) =>
    onChange(items.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    onChange(next);
  };
  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-3xl">Announcement bar</h2>
        <p className="text-cocoa-400 mt-1 text-sm">
          The thin bar above the logo, on every page. Shown in this order; phones rotate through
          them.
        </p>
      </header>
      <TokenHint threshold={threshold} />
      <ol className="space-y-4" data-testid="announcement-list">
        {items.map((a, i) => (
          <li key={a.id} className="border-cocoa-100 space-y-3 border p-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_260px]">
              <Input
                label={`Announcement ${i + 1}`}
                value={a.text}
                maxLength={120}
                onChange={(e) => update(a.id, { text: e.target.value })}
              />
              <Input
                label="Link (optional)"
                value={a.href ?? ''}
                maxLength={300}
                placeholder="/shipping"
                onChange={(e) => update(a.id, { href: e.target.value.trim() || null })}
                error={
                  a.href && !isSafeHref(a.href) ? 'Use a site path or https:// address' : undefined
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={a.isActive}
                  onChange={(e) => update(a.id, { isActive: e.target.checked })}
                />
                Active
              </label>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move announcement ${i + 1} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                ↑
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Move announcement ${i + 1} down`}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  update(a.id, { text: `${a.text} ${FREE_SHIPPING_TOKEN}`.slice(0, 120) })
                }
              >
                Insert free-shipping amount
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onChange(items.filter((x) => x.id !== a.id))}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {items.length < 10 && (
        <Button
          variant="secondary"
          onClick={() =>
            onChange([
              ...items,
              { id: uid('ann'), text: 'New announcement', href: null, isActive: false },
            ])
          }
        >
          Add announcement
        </Button>
      )}
    </div>
  );
}

// ───────────── Collections ─────────────

function CollectionsPanel({
  value,
  onChange,
  options,
}: {
  value: HomepageContent['collections'];
  onChange: (v: HomepageContent['collections']) => void;
  options: HomepageAdminState['options']['collections'];
}) {
  const flagged = options.find((c) => c.isFeatured && c.isActive);
  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-3xl">Featured collections</h2>
        <p className="text-cocoa-400 mt-1 text-sm">
          Which existing collections the homepage highlights. Collections and their products are
          managed in the catalogue; nothing is copied.
        </p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Featured collection (dark section)">
          <select
            className={selectClass}
            value={value.featuredSlug ?? ''}
            onChange={(e) => onChange({ ...value, featuredSlug: e.target.value || null })}
          >
            <option value="">
              Automatic — the catalogue’s featured collection{flagged ? ` (${flagged.name})` : ''}
            </option>
            {options.map((c) => (
              <option key={c.slug} value={c.slug} disabled={!c.isActive}>
                {c.name}
                {c.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Collection spotlight">
          <select
            className={selectClass}
            value={value.spotlightSlug ?? ''}
            onChange={(e) => onChange({ ...value, spotlightSlug: e.target.value || null })}
          >
            <option value="">None (section hidden)</option>
            {options.map((c) => (
              <option key={c.slug} value={c.slug} disabled={!c.isActive}>
                {c.name}
                {c.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </div>
  );
}

// ───────────── Sections ─────────────

/** Checkbox that flips immediately and reverts if the save fails. */
function OptimisticToggle({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: (next: boolean) => Promise<boolean>;
}) {
  const [pending, setPending] = useState<boolean | null>(null);
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={pending ?? checked}
      disabled={pending !== null}
      onChange={(e) => {
        const next = e.target.checked;
        setPending(next);
        void onToggle(next).finally(() => setPending(null));
      }}
    />
  );
}

function SectionsPanel({ state, call, run }: { state: HomepageAdminState; call: Call; run: Run }) {
  const sections = state.draft.sections;
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const save = (ids: string[]) =>
    run('Could not reorder', () =>
      call<HomepageAdminState>('/admin/homepage/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ ids }),
      }),
    );

  function move(i: number, d: -1 | 1) {
    const ids = sections.map((s) => s.id);
    [ids[i], ids[i + d]] = [ids[i + d]!, ids[i]!];
    void save(ids);
  }

  function drop(e: DragEvent, targetId: string) {
    e.preventDefault();
    if (!drag || drag === targetId) return;
    const ids = sections.map((s) => s.id).filter((id) => id !== drag);
    ids.splice(ids.indexOf(targetId), 0, drag);
    setDrag(null);
    setOver(null);
    void save(ids);
  }

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-3xl">Homepage sections</h2>
        <p className="text-cocoa-400 mt-1 text-sm">
          Drag to reorder (or use the arrows), and switch sections on or off. Changes are saved to
          the draft.
        </p>
      </header>
      <ol className="divide-cocoa-100 border-cocoa-100 divide-y border" data-testid="section-list">
        {sections.map((s, i) => (
          <li
            key={s.id}
            draggable
            onDragStart={() => setDrag(s.id)}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(s.id);
            }}
            onDrop={(e) => drop(e, s.id)}
            className={cn(
              'flex items-center gap-3 p-3',
              drag === s.id && 'opacity-50',
              over === s.id && drag !== s.id && 'bg-champagne-50',
            )}
            data-section={s.type === 'banner' ? `banner:${s.banner.title}` : s.type}
          >
            <span aria-hidden className="text-cocoa-300 cursor-grab select-none">
              ⋮⋮
            </span>
            <span className="text-cocoa-300 w-6 text-xs">{i + 1}</span>
            <span className="flex-1 text-sm">
              {s.type === 'banner' ? `Banner: ${s.banner.title}` : SECTION_LABELS[s.type]}
            </span>
            <label className="flex items-center gap-2 text-xs">
              <OptimisticToggle
                checked={s.enabled}
                label={`Show ${s.type === 'banner' ? s.banner.title : SECTION_LABELS[s.type]}`}
                onToggle={(enabled) =>
                  run('Could not update', () =>
                    call<HomepageAdminState>(`/admin/homepage/sections/${s.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ enabled }),
                    }),
                  )
                }
              />
              Visible
            </label>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Move ${s.type === 'banner' ? s.banner.title : SECTION_LABELS[s.type]} up`}
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              ↑
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Move ${s.type === 'banner' ? s.banner.title : SECTION_LABELS[s.type]} down`}
              disabled={i === sections.length - 1}
              onClick={() => move(i, 1)}
            >
              ↓
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ───────────── Preview & publish ─────────────

const DEVICES = [
  ['desktop', 'Desktop', 1440, 900],
  ['tablet', 'Tablet', 820, 1180],
  ['mobile', 'Mobile', 390, 844],
] as const;

function PublishPanel({
  state,
  unsaved,
  busy,
  previewKey,
  onSave,
  onPublish,
  onDiscard,
  onRestore,
}: {
  state: HomepageAdminState;
  unsaved: boolean;
  busy: boolean;
  previewKey: number;
  onSave: () => Promise<boolean>;
  onPublish: (note: string) => Promise<void>;
  onDiscard: () => Promise<void>;
  onRestore: (id: string, version: number) => Promise<void>;
}) {
  const [device, setDevice] = useState<(typeof DEVICES)[number][0]>('desktop');
  const [note, setNote] = useState('');
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const d = DEVICES.find((x) => x[0] === device)!;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / d[2])));
    ro.observe(el);
    return () => ro.disconnect();
  }, [d]);

  return (
    <div className="space-y-8">
      <header>
        <h2 className="text-3xl">Preview & publish</h2>
        <p className="text-cocoa-400 mt-1 text-sm">
          The preview shows the saved draft exactly as customers will see it. Publishing makes it
          live in one step; earlier versions can be restored at any time.
        </p>
      </header>

      {unsaved && (
        <p
          className="border-champagne-300 bg-champagne-50 flex flex-wrap items-center justify-between gap-3 border p-4 text-sm"
          role="status"
        >
          You have unsaved edits. The preview shows the last saved draft.
          <Button size="sm" onClick={() => void onSave()}>
            Save draft
          </Button>
        </p>
      )}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Preview device" className="flex gap-2">
            {DEVICES.map(([id, label]) => (
              <Button
                key={id}
                size="sm"
                variant={device === id ? 'primary' : 'secondary'}
                aria-pressed={device === id}
                onClick={() => setDevice(id)}
              >
                Preview {label}
              </Button>
            ))}
          </div>
          <a
            href="/admin/preview/homepage"
            target="_blank"
            rel="noopener"
            className="tracking-luxe text-cocoa-500 hover:text-champagne-600 text-[11px] uppercase"
          >
            Open preview in a new tab ↗
          </a>
        </div>
        <div
          ref={frame}
          className="bg-ivory-300 mt-4 overflow-hidden"
          style={{ height: d[3] * scale }}
        >
          <iframe
            key={`${previewKey}-${device}`}
            title={`Homepage draft preview (${d[1]})`}
            src="/admin/preview/homepage"
            width={d[2]}
            height={d[3]}
            className="bg-ivory-50 mx-auto origin-top-left border-0"
            style={{ transform: `scale(${scale})`, width: d[2], height: d[3] }}
            data-testid="preview-frame"
          />
        </div>
      </div>

      <div className="border-cocoa-100 space-y-4 border p-5">
        <h3 className="text-xl">Publish</h3>
        {state.publishProblems.length > 0 ? (
          <div className="text-danger text-sm" role="alert">
            <p className="font-medium">Fix these before publishing:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5" data-testid="publish-problems">
              {state.publishProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-cocoa-400 text-sm">
            {state.hasUnpublishedChanges || unsaved
              ? 'The draft is ready to publish.'
              : 'The live homepage already matches the draft.'}
          </p>
        )}
        <Input
          label="Note (optional)"
          value={note}
          maxLength={200}
          placeholder="e.g. Diwali hero video"
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap gap-3">
          <Button
            onClick={() => void onPublish(note).then(() => setNote(''))}
            loading={busy}
            disabled={state.publishProblems.length > 0 && !unsaved}
          >
            Publish changes
          </Button>
          <Button
            variant="ghost"
            onClick={() => void onDiscard()}
            disabled={busy || (!state.hasUnpublishedChanges && !unsaved)}
          >
            Discard draft
          </Button>
        </div>
      </div>

      <div>
        <h3 className="text-xl">Version history</h3>
        <ol
          className="divide-cocoa-100 border-cocoa-100 mt-4 divide-y border"
          data-testid="revision-list"
        >
          {state.revisions.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="w-12 font-medium">v{r.version}</span>
              <span className="text-cocoa-400 flex-1">
                {new Date(r.publishedAt).toLocaleString('en-IN')} · {r.publishedBy ?? 'Unknown'}
                {r.note ? ` · ${r.note}` : ''}
              </span>
              {r.isLive ? (
                <span className="bg-cocoa-600 text-ivory-50 px-2 py-0.5 text-[10px] uppercase tracking-wider">
                  Live
                </span>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void onRestore(r.id, r.version)}
                  disabled={busy}
                >
                  Restore
                </Button>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
