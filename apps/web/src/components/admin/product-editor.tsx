'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { SIZE_CODES } from '@aureva/shared';
import type {
  AdminColour,
  AdminImage,
  AdminLookups,
  AdminProductDetail,
  AdminVariantFull,
} from '@aureva/shared';
import type { Call } from '@/components/admin/admin-app';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { API_URL, ApiRequestError } from '@/lib/api';
import { paiseToRupees, rupeesToPaise } from '@/lib/catalog';
import { cn } from '@/lib/cn';

const msg = (e: unknown) => (e instanceof ApiRequestError ? e.message : 'Request failed');
const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

interface Form {
  name: string;
  categoryId: string;
  isFeatured: boolean;
  collectionIds: string[];
  shortDescription: string;
  description: string;
  fabric: string;
  craft: string;
  embroidery: string;
  neckline: string;
  sleeves: string;
  silhouette: string;
  careInstructions: string;
  attributes: { label: string; value: string }[];
  seoTitle: string;
  seoDescription: string;
}

const toForm = (d: AdminProductDetail): Form => ({
  name: d.name,
  categoryId: d.categoryId,
  isFeatured: d.isFeatured,
  collectionIds: d.collectionIds,
  shortDescription: d.shortDescription ?? '',
  description: d.description ?? '',
  fabric: d.fabric ?? '',
  craft: d.craft ?? '',
  embroidery: d.embroidery ?? '',
  neckline: d.neckline ?? '',
  sleeves: d.sleeves ?? '',
  silhouette: d.silhouette ?? '',
  careInstructions: d.careInstructions ?? '',
  attributes: d.attributes,
  seoTitle: d.seoTitle ?? '',
  seoDescription: d.seoDescription ?? '',
});

export function ProductEditor({
  id,
  call,
  token,
  lookups: initialLookups,
  onChanged,
}: {
  id: string;
  call: Call;
  token: string;
  lookups: AdminLookups;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [d, setD] = useState<AdminProductDetail | null>(null);
  const [lookups, setLookups] = useState(initialLookups);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [pricing, setPricing] = useState({ regular: '', sale: '' });
  const [pricingError, setPricingError] = useState<string>();

  const adopt = useCallback((next: AdminProductDetail, resetForm = false) => {
    setD(next);
    setPricing({ regular: paiseToRupees(next.regularPrice), sale: paiseToRupees(next.salePrice) });
    if (resetForm) setForm(toForm(next));
  }, []);

  const reload = useCallback(async () => {
    adopt(await call<AdminProductDetail>(`/admin/products/${id}`));
    await onChanged();
  }, [adopt, call, id, onChanged]);

  useEffect(() => {
    void call<AdminProductDetail>(`/admin/products/${id}`)
      .then((x) => adopt(x, true))
      .catch((e) => toast.error('Could not load product', msg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  /** Runs a change; the API returns the refreshed product so the screen never goes stale. */
  async function act(fn: () => Promise<AdminProductDetail>, ok?: string, resetForm = false) {
    setBusy(true);
    try {
      adopt(await fn(), resetForm);
      await onChanged();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error('Could not save', msg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!d || !form) return <p className="text-cocoa-300 text-sm">Loading…</p>;
  const published = d.status === 'ACTIVE';
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });

  async function savePricing(e: FormEvent) {
    e.preventDefault();
    const r = rupeesToPaise(pricing.regular);
    const s = rupeesToPaise(pricing.sale);
    if (r === 'invalid' || s === 'invalid')
      return setPricingError('Enter amounts in rupees, e.g. 3499 or 3499.50');
    if (s !== null && (r === null || s >= r))
      return setPricingError('Sale price must be lower than the regular price');
    setPricingError(undefined);
    await act(async () => {
      await call(`/admin/products/${id}/pricing`, json('PATCH', { regularPrice: r, salePrice: s }));
      return call<AdminProductDetail>(`/admin/products/${id}`);
    }, 'Pricing saved');
  }

  return (
    <div className="space-y-10">
      {/* Header / publishing */}
      <section className="border-cocoa-100 bg-ivory-50 border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-4xl">{d.name}</h2>
            <p className="text-cocoa-300 mt-1 text-xs">
              /products/{d.slug} ·{' '}
              <span className={published ? 'text-success' : 'text-cocoa-500'} data-testid="status">
                {published ? 'Published' : 'Draft (hidden from customers)'}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href={`/admin/preview/${d.id}`} target="_blank">
              <Button variant="secondary" size="sm">
                Preview
              </Button>
            </Link>
            {published ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  act(() => call(`/admin/products/${id}/unpublish`, json('POST')), 'Unpublished')
                }
              >
                Unpublish
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={busy || d.missing.length > 0}
                onClick={() =>
                  act(() => call(`/admin/products/${id}/publish`, json('POST')), 'Published')
                }
              >
                Publish
              </Button>
            )}
          </div>
        </div>
        {!published && d.missing.length > 0 && (
          <div
            className="border-champagne-300 bg-champagne-50 mt-5 border p-4 text-sm"
            data-testid="missing"
          >
            <p className="text-cocoa-600 font-medium">Still needed before this can be published:</p>
            <ul className="text-cocoa-500 mt-2 grid list-disc gap-x-8 pl-5 sm:grid-cols-2">
              {d.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        {!published && d.missing.length === 0 && (
          <p className="text-success mt-4 text-sm">This product can be published.</p>
        )}
        {d.recommended.length > 0 && (
          <div className="border-cocoa-100 mt-5 border p-4 text-sm" data-testid="recommended">
            <p className="text-cocoa-600 font-medium">
              Not required to publish, but customers cannot buy it until these are entered:
            </p>
            <ul className="text-cocoa-400 mt-2 grid list-disc gap-x-8 pl-5 sm:grid-cols-2">
              {d.recommended.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <p className="text-cocoa-300 mt-2 text-xs">
              Until then the page shows “Price to be announced” and the item cannot be added to the
              bag.
            </p>
          </div>
        )}
      </section>

      {/* Details */}
      <Card title="Details">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              () => call(`/admin/products/${id}`, json('PATCH', form)),
              'Details saved',
              true,
            );
          }}
          className="grid gap-5 sm:grid-cols-2"
        >
          <Input label="Name" value={form.name} onChange={(e) => set('name', e.target.value)} />
          <Select
            label="Category"
            value={form.categoryId}
            onChange={(v) => set('categoryId', v)}
            options={lookups.categories.map((c) => [c.id, c.name])}
          />
          <Input
            label="Short description"
            value={form.shortDescription}
            onChange={(e) => set('shortDescription', e.target.value)}
            className="sm:col-span-2"
          />
          <label className="block sm:col-span-2">
            <Label>Description</Label>
            <textarea
              rows={5}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 w-full border p-3 text-sm focus:outline-none"
            />
          </label>
          <Input
            label="Fabric"
            value={form.fabric}
            onChange={(e) => set('fabric', e.target.value)}
            placeholder="Not set"
          />
          <Input label="Craft" value={form.craft} onChange={(e) => set('craft', e.target.value)} />
          <Input
            label="Embroidery / work"
            value={form.embroidery}
            onChange={(e) => set('embroidery', e.target.value)}
          />
          <Input
            label="Neckline"
            value={form.neckline}
            onChange={(e) => set('neckline', e.target.value)}
          />
          <Input
            label="Sleeves"
            value={form.sleeves}
            onChange={(e) => set('sleeves', e.target.value)}
          />
          <Input
            label="Silhouette"
            value={form.silhouette}
            onChange={(e) => set('silhouette', e.target.value)}
          />
          <Input
            label="Care instructions"
            value={form.careInstructions}
            onChange={(e) => set('careInstructions', e.target.value)}
            className="sm:col-span-2"
          />

          <fieldset className="sm:col-span-2">
            <Label as="legend">Extra details (e.g. Straps, Details)</Label>
            {form.attributes.map((a, i) => (
              <div key={i} className="mb-2 grid grid-cols-[1fr_2fr_auto] gap-2">
                <input
                  aria-label={`Detail ${i + 1} label`}
                  value={a.label}
                  onChange={(e) =>
                    set(
                      'attributes',
                      form.attributes.map((x, j) =>
                        j === i ? { ...x, label: e.target.value } : x,
                      ),
                    )
                  }
                  className={inputCls}
                />
                <input
                  aria-label={`Detail ${i + 1} value`}
                  value={a.value}
                  onChange={(e) =>
                    set(
                      'attributes',
                      form.attributes.map((x, j) =>
                        j === i ? { ...x, value: e.target.value } : x,
                      ),
                    )
                  }
                  className={inputCls}
                />
                <button
                  type="button"
                  onClick={() =>
                    set(
                      'attributes',
                      form.attributes.filter((_, j) => j !== i),
                    )
                  }
                  className="text-danger px-2 text-xs underline"
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => set('attributes', [...form.attributes, { label: '', value: '' }])}
              className="text-cocoa-500 text-xs underline underline-offset-4"
            >
              Add a detail
            </button>
          </fieldset>

          <fieldset className="sm:col-span-2">
            <Label as="legend">Collections</Label>
            <ul className="space-y-2">
              {lookups.collections.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.collectionIds.includes(c.id)}
                      onChange={(e) =>
                        set(
                          'collectionIds',
                          e.target.checked
                            ? [...form.collectionIds, c.id]
                            : form.collectionIds.filter((x) => x !== c.id),
                        )
                      }
                      className="accent-cocoa-500 size-4"
                    />
                    {c.name}
                  </label>
                  <span className={c.isActive ? 'text-success text-xs' : 'text-cocoa-300 text-xs'}>
                    {c.isActive ? 'Visible to customers' : 'Hidden'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await call(
                          `/admin/collections/${c.id}`,
                          json('PATCH', { isActive: !c.isActive }),
                        );
                        setLookups(await call<AdminLookups>('/admin/lookups'));
                        toast.success(
                          c.isActive ? 'Collection hidden' : 'Collection is now visible',
                        );
                      } catch (e) {
                        toast.error('Could not update collection', msg(e));
                      }
                    }}
                    className="text-xs underline underline-offset-4"
                  >
                    {c.isActive ? 'Hide' : 'Make visible'}
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>

          <label className="flex items-center gap-3 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={form.isFeatured}
              onChange={(e) => set('isFeatured', e.target.checked)}
              className="accent-cocoa-500 size-4"
            />
            Featured product
          </label>

          <Input
            label="SEO title"
            value={form.seoTitle}
            onChange={(e) => set('seoTitle', e.target.value)}
            hint="Max 70 characters. Leave empty to use the product name."
          />
          <Input
            label="SEO description"
            value={form.seoDescription}
            onChange={(e) => set('seoDescription', e.target.value)}
            hint="Max 180 characters."
          />
          <div className="sm:col-span-2">
            <Button type="submit" loading={busy}>
              Save details
            </Button>
          </div>
        </form>
      </Card>

      {/* Pricing */}
      <Card title="Pricing">
        <form
          onSubmit={savePricing}
          className="grid max-w-xl items-start gap-4 sm:grid-cols-[1fr_1fr_auto]"
        >
          <Input
            label="Regular price (₹)"
            inputMode="decimal"
            value={pricing.regular}
            placeholder="Not set"
            onChange={(e) => setPricing({ ...pricing, regular: e.target.value })}
          />
          <Input
            label="Sale price (₹)"
            inputMode="decimal"
            value={pricing.sale}
            placeholder="None"
            error={pricingError}
            onChange={(e) => setPricing({ ...pricing, sale: e.target.value })}
          />
          <Button type="submit" className="mt-7 h-12" loading={busy}>
            Save
          </Button>
        </form>
      </Card>

      {/* Colours */}
      <Card title="Colours, sizes, SKUs and stock">
        <div className="space-y-10">
          {d.colours.map((c) => (
            <ColourBlock
              key={c.slug}
              product={d}
              colour={c}
              call={call}
              token={token}
              lookups={lookups}
              act={act}
              busy={busy}
              reload={reload}
            />
          ))}
          <BulkVariantBuilder
            product={d}
            onAdd={(body) => act(() => call(`/admin/products/${id}/variants/bulk`, json('POST', body)), 'Variants created')}
          />
          <AddColour
            onAdd={(body) =>
              act(() => call(`/admin/products/${id}/colours`, json('POST', body)), 'Colour added')
            }
          />
        </div>
      </Card>
    </div>
  );
}

const inputCls =
  'border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-10 w-full border px-3 text-sm focus:outline-none';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-cocoa-100 bg-ivory-50 border p-6 sm:p-8">
      <h3 className="mb-6 text-3xl">{title}</h3>
      {children}
    </section>
  );
}
function Label({ children, as: Tag = 'span' }: { children: ReactNode; as?: 'span' | 'legend' }) {
  return (
    <Tag className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">
      {children}
    </Tag>
  );
}
function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="block">
      <Label>{label}</Label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="border-cocoa-100 bg-ivory-50 h-12 w-full border px-3 text-sm"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

type Act = (fn: () => Promise<AdminProductDetail>, ok?: string, reset?: boolean) => Promise<void>;

function ColourBlock({
  product,
  colour: c,
  call,
  token,
  lookups,
  act,
  busy,
  reload,
}: {
  product: AdminProductDetail;
  colour: AdminColour;
  call: Call;
  token: string;
  lookups: AdminLookups;
  act: Act;
  busy: boolean;
  reload: () => Promise<void>;
}) {
  const toast = useToast();
  const [edit, setEdit] = useState({ name: c.name, hex: c.hex ?? '#cccccc', title: c.title ?? '' });
  const base = `/admin/products/${product.id}/colours/${c.slug}`;
  const free = SIZE_CODES.filter((s) => !c.variants.some((v) => v.size === s));
  const [newSize, setNewSize] = useState<string>('');

  async function upload(file: File) {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch(`${API_URL}${base}/images`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message ?? 'Upload failed');
      toast.success('Image uploaded');
      await reload();
    } catch (e) {
      toast.error('Upload failed', e instanceof Error ? e.message : 'Try again');
    }
  }

  return (
    <div className="border-cocoa-100 border p-5" data-colour={c.slug}>
      <div className="flex flex-wrap items-end gap-4">
        <span
          aria-hidden
          className="border-cocoa-100 mb-2 size-8 rounded-full border"
          style={{
            background: c.hexEnd
              ? `linear-gradient(160deg,${c.hex},${c.hexEnd})`
              : (c.hex ?? '#ccc'),
          }}
        />
        <div className="w-44">
          <Input
            label="Colour name"
            value={edit.name}
            onChange={(e) => setEdit({ ...edit, name: e.target.value })}
          />
        </div>
        <label className="block">
          <Label>Swatch</Label>
          <input
            type="color"
            value={edit.hex}
            onChange={(e) => setEdit({ ...edit, hex: e.target.value })}
            className="border-cocoa-100 h-12 w-16 border"
          />
        </label>
        <div className="min-w-48 flex-1">
          <Input
            label="Display title"
            value={edit.title}
            onChange={(e) => setEdit({ ...edit, title: e.target.value })}
            placeholder={`${product.name} in ${c.name}`}
          />
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="mb-0.5 h-12"
          disabled={busy}
          onClick={() =>
            act(
              () =>
                call(
                  base,
                  json('PATCH', {
                    name: edit.name,
                    hex: edit.hex.toUpperCase(),
                    title: edit.title || null,
                  }),
                ),
              'Colour saved',
            )
          }
        >
          Save colour
        </Button>
        <button
          type="button"
          onClick={() =>
            window.confirm(`Remove ${c.name} and all its sizes?`) &&
            void act(() => call(base, json('DELETE')), 'Colour removed')
          }
          className="text-danger mb-3 text-xs underline underline-offset-4"
        >
          Remove colour
        </button>
      </div>

      <h4 className="tracking-luxe text-cocoa-400 mt-6 text-[11px] uppercase">Sizes</h4>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {c.variants.map((v) => (
          <VariantRow
            key={v.id}
            v={v}
            call={call}
            act={act}
            product={product}
            busy={busy}
            reload={reload}
          />
        ))}
      </ul>
      {free.length > 0 && (
        <form
          className="mt-3 flex items-center gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (newSize)
              void act(
                () => call(`${base}/sizes`, json('POST', { size: newSize })),
                'Size added',
              ).then(() => setNewSize(''));
          }}
        >
          <select
            aria-label={`Add size to ${c.name}`}
            value={newSize}
            onChange={(e) => setNewSize(e.target.value)}
            className="border-cocoa-100 bg-ivory-50 h-9 border px-2 text-sm"
          >
            <option value="">Add size…</option>
            {free.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="ghost" disabled={!newSize || busy}>
            Add
          </Button>
        </form>
      )}

      <h4 className="tracking-luxe text-cocoa-400 mt-8 text-[11px] uppercase">Images</h4>
      <ul className="mt-3 grid gap-4 sm:grid-cols-3">
        {c.images.map((img, i) => (
          <ImageCard
            key={img.id}
            img={img}
            index={i}
            count={c.images.length}
            act={act}
            call={call}
            neighbours={[c.images[i - 1], c.images[i + 1]]}
          />
        ))}
      </ul>
      <div className="mt-4">
        <label className={cn('text-sm', !lookups.cloudinaryConfigured && 'opacity-60')}>
          <span className="tracking-luxe text-cocoa-400 mr-3 text-[11px] uppercase">
            Upload image
          </span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={!lookups.cloudinaryConfigured}
            aria-label={`Upload image for ${c.name}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = '';
            }}
          />
        </label>
        {!lookups.cloudinaryConfigured && (
          <p className="text-cocoa-300 mt-2 text-xs">
            Uploads are disabled until CLOUDINARY_URL is set on the API server.
          </p>
        )}
      </div>
    </div>
  );
}

function VariantRow({
  v,
  call,
  act,
  product,
  busy,
  reload,
}: {
  v: AdminVariantFull;
  call: Call;
  act: Act;
  product: AdminProductDetail;
  busy: boolean;
  reload: () => Promise<void>;
}) {
  const toast = useToast();
  const [sku, setSku] = useState(v.sku ?? '');
  const [qty, setQty] = useState(v.quantity === null ? '' : String(v.quantity));
  const [price, setPrice] = useState(paiseToRupees(v.priceOverride));
  const skuDirty = sku.trim() !== (v.sku ?? '');
  const qtyDirty = qty !== (v.quantity === null ? '' : String(v.quantity));
  const priceDirty = price !== paiseToRupees(v.priceOverride);

  async function saveQty() {
    if (!/^\d{1,6}$/.test(qty)) return toast.error('Enter a whole number', `Stock for ${v.size}`);
    try {
      await call(`/admin/variants/${v.id}/inventory`, json('PUT', { quantity: Number(qty) }));
      toast.success('Stock saved', `${v.size}: ${qty}`);
      await reload();
    } catch (e) {
      toast.error('Could not save stock', msg(e));
    }
  }

  async function savePrice() {
    const amount = rupeesToPaise(price);
    if (amount === 'invalid') return toast.error('Enter a valid price', `Selling price for ${v.size}`);
    await act(() => call(`/admin/variants/${v.id}`, json('PATCH', { priceOverride: amount })), 'Price saved');
  }

  return (
    <li
      className={cn('border-cocoa-100 border p-3 text-sm', !v.isActive && 'opacity-60')}
      data-variant={v.id}
    >
      <p className="font-display text-cocoa-600 text-xl">
        {v.size}
        {!v.isActive && <span className="text-cocoa-300 ml-2 text-xs">inactive</span>}
      </p>
      <label className="mt-2 block">
        <span className="text-cocoa-300 text-[10px] uppercase">SKU</span>
        <div className="mt-1 flex gap-2">
          <input
            aria-label={`SKU for ${v.size}`}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder="Not set"
            className={inputCls}
          />
          <button
            type="button"
            disabled={!skuDirty || busy}
            onClick={() =>
              act(
                () => call(`/admin/variants/${v.id}`, json('PATCH', { sku: sku.trim() || null })),
                'SKU saved',
              )
            }
            className="bg-cocoa-500 text-ivory-50 h-10 px-3 text-xs disabled:opacity-40"
          >
            Set
          </button>
          <button type="button" disabled={!sku} onClick={() => void navigator.clipboard.writeText(sku)} className="text-cocoa-400 px-2 text-xs underline disabled:opacity-40">Copy</button>
        </div>
      </label>
      <label className="mt-2 block">
        <span className="text-cocoa-300 text-[10px] uppercase">Selling price (₹)</span>
        <div className="mt-1 flex gap-2">
          <input aria-label={`Price for ${v.size}`} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Use product price" className={inputCls} />
          <button type="button" disabled={!priceDirty || busy} onClick={() => void savePrice()} className="bg-cocoa-500 text-ivory-50 h-10 px-3 text-xs disabled:opacity-40">Set</button>
        </div>
      </label>
      <label className="mt-2 block">
        <span className="text-cocoa-300 text-[10px] uppercase">
          Stock {v.reservedQuantity > 0 && `(${v.reservedQuantity} reserved)`}
        </span>
        <div className="mt-1 flex gap-2">
          <input
            aria-label={`Stock for ${v.size}`}
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="Not set"
            className={inputCls}
          />
          <button
            type="button"
            disabled={!qtyDirty}
            onClick={() => void saveQty()}
            className="bg-cocoa-500 text-ivory-50 h-10 px-3 text-xs disabled:opacity-40"
          >
            Set
          </button>
        </div>
      </label>
      <div className="mt-3 flex gap-4 text-xs">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            act(
              () => call(`/admin/variants/${v.id}`, json('PATCH', { isActive: !v.isActive })),
              v.isActive ? 'Size deactivated' : 'Size activated',
            )
          }
          className="underline underline-offset-4"
        >
          {v.isActive ? 'Deactivate' : 'Activate'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            window.confirm(`Remove size ${v.size}?`) &&
            void act(() => call(`/admin/variants/${v.id}`, json('DELETE')), 'Size removed')
          }
          className="text-danger underline underline-offset-4"
        >
          Remove
        </button>
      </div>
      <span className="sr-only">{product.name}</span>
    </li>
  );
}

function ImageCard({
  img,
  index,
  count,
  act,
  call,
  neighbours,
}: {
  img: AdminImage;
  index: number;
  count: number;
  act: Act;
  call: Call;
  neighbours: (AdminImage | undefined)[];
}) {
  const [alt, setAlt] = useState(img.altText ?? '');
  const swap = (other: AdminImage | undefined) => {
    if (!other) return;
    // Swap sort positions with the neighbour, then re-read.
    void act(async () => {
      await call(`/admin/images/${other.id}`, json('PATCH', { sortOrder: img.sortOrder }));
      return call(`/admin/images/${img.id}`, json('PATCH', { sortOrder: other.sortOrder }));
    });
  };
  return (
    <li className="border-cocoa-100 border p-3 text-sm" data-image={img.id}>
      <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
        <Image src={img.url} alt={img.altText ?? ''} fill sizes="200px" className="object-cover" />
        {img.isPrimary && (
          <span className="bg-ivory-50/90 tracking-luxe absolute left-2 top-2 px-2 py-0.5 text-[9px] uppercase">
            Primary
          </span>
        )}
      </div>
      <input
        aria-label="Alt text"
        value={alt}
        onChange={(e) => setAlt(e.target.value)}
        className={cn(inputCls, 'mt-3')}
      />
      <div className="mt-2 flex flex-wrap gap-3 text-xs">
        <button
          type="button"
          disabled={alt === (img.altText ?? '')}
          onClick={() =>
            act(
              () => call(`/admin/images/${img.id}`, json('PATCH', { altText: alt })),
              'Alt text saved',
            )
          }
          className="underline underline-offset-4 disabled:opacity-40"
        >
          Save alt
        </button>
        {!img.isPrimary && (
          <button
            type="button"
            onClick={() =>
              act(
                () => call(`/admin/images/${img.id}`, json('PATCH', { isPrimary: true })),
                'Primary image set',
              )
            }
            className="underline underline-offset-4"
          >
            Make primary
          </button>
        )}
        <button
          type="button"
          disabled={index === 0}
          aria-label="Move earlier"
          onClick={() => swap(neighbours[0])}
          className="underline disabled:opacity-30"
        >
          ←
        </button>
        <button
          type="button"
          disabled={index === count - 1}
          aria-label="Move later"
          onClick={() => swap(neighbours[1])}
          className="underline disabled:opacity-30"
        >
          →
        </button>
        <button
          type="button"
          onClick={() =>
            window.confirm('Remove this image from the product? The stored original is kept.') &&
            void act(() => call(`/admin/images/${img.id}`, json('DELETE')), 'Image removed')
          }
          className="text-danger underline underline-offset-4"
        >
          Remove
        </button>
      </div>
    </li>
  );
}

function AddColour({ onAdd }: { onAdd: (body: unknown) => Promise<void> }) {
  const [name, setName] = useState('');
  const [hex, setHex] = useState('#cccccc');
  const [sizes, setSizes] = useState<string[]>(['S', 'M', 'L']);
  const [code, setCode] = useState('');
  return (
    <form
      className="border-cocoa-100 border border-dashed p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const suggested = ({ 'powder blue': 'PB', 'dark blue': 'DB', 'light blue': 'LB', pink: 'PK', yellow: 'YL', 'lemon yellow': 'LY', white: 'WH', black: 'BK', red: 'RD', green: 'GR', beige: 'BG', maroon: 'MR', lavender: 'LV' } as Record<string, string>)[name.trim().toLowerCase()] ?? name.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase();
        void onAdd({ name, code: code || suggested, hex: hex.toUpperCase(), sizes: sizes.map((size) => ({ size })) }).then(
          () => { setName(''); setCode(''); },
        );
      }}
    >
      <h4 className="tracking-luxe text-cocoa-400 text-[11px] uppercase">Add a colour</h4>
      <div className="mt-3 flex flex-wrap items-end gap-4">
        <div className="w-52">
          <Input label="Colour name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="w-32">
          <Input label="Colour code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Auto" />
        </div>
        <label className="block">
          <Label>Swatch</Label>
          <input
            type="color"
            value={hex}
            onChange={(e) => setHex(e.target.value)}
            className="border-cocoa-100 h-12 w-16 border"
          />
        </label>
        <fieldset className="flex items-center gap-3 pb-3 text-sm">
          <legend className="sr-only">Sizes</legend>
          {SIZE_CODES.map((s) => (
            <label key={s} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={sizes.includes(s)}
                onChange={(e) =>
                  setSizes(e.target.checked ? [...sizes, s] : sizes.filter((x) => x !== s))
                }
                className="accent-cocoa-500"
              />
              {s}
            </label>
          ))}
        </fieldset>
        <Button
          type="submit"
          size="sm"
          className="mb-0.5 h-12"
          disabled={name.trim().length < 2 || sizes.length === 0}
        >
          Add colour
        </Button>
      </div>
      <p className="text-cocoa-300 mt-2 text-xs">
        SKUs are generated automatically. Enter stock in variant management.
      </p>
    </form>
  );
}

type DraftColour = { name: string; code: string; hex: string };
type DraftVariant = { mode: 'AUTO' | 'CUSTOM'; sku: string; price: string; stock: string; active: boolean };
const DEFAULT_CODES: Record<string, string> = { 'powder blue': 'PB', 'dark blue': 'DB', 'light blue': 'LB', pink: 'PK', yellow: 'YL', 'lemon yellow': 'LY', white: 'WH', black: 'BK', red: 'RD', green: 'GR', beige: 'BG', maroon: 'MR', lavender: 'LV' };
const productCodeFor = (name: string) => name.trim().split(/\s+/)[0]!.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 24);
const colourCodeFor = (name: string) => DEFAULT_CODES[name.trim().toLowerCase()] ?? name.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 8);

function BulkVariantBuilder({ product, onAdd }: { product: AdminProductDetail; onAdd: (body: unknown) => Promise<void> }) {
  const [code, setCode] = useState(product.productCode ?? productCodeFor(product.name));
  const [colours, setColours] = useState<DraftColour[]>([{ name: 'Powder Blue', code: 'PB', hex: '#A8C8DC' }]);
  const [sizes, setSizes] = useState<string[]>(['S', 'M', 'L']);
  const [drafts, setDrafts] = useState<Record<string, DraftVariant>>({});
  const [bulkPrice, setBulkPrice] = useState('');
  const [bulkStock, setBulkStock] = useState('0');
  const [removed, setRemoved] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selected = colours.filter((c) => c.name.trim() && c.code.trim());
  const combos = selected.flatMap((c) => sizes.map((size) => ({ colour: c, size, key: `${c.name.toLowerCase()}|${size}` })));
  const exists = (name: string, size: string) => product.colours.some((c) => c.name.toLowerCase() === name.toLowerCase() && c.variants.some((v) => v.size === size));
  const editable = combos.filter((x) => !exists(x.colour.name, x.size) && !removed.includes(x.key));
  const draft = (key: string): DraftVariant => drafts[key] ?? { mode: 'AUTO', sku: '', price: '', stock: '0', active: true };
  const update = (key: string, value: Partial<DraftVariant>) => setDrafts((old) => ({ ...old, [key]: { ...draft(key), ...value } }));
  const generated = (c: DraftColour, size: string) => `AUR-${code.trim().toUpperCase()}-${c.code.trim().toUpperCase()}-${size}`;
  const applyBulk = () => {
    const price = bulkPrice.trim();
    setDrafts((old) => {
      const next = { ...old };
      for (const item of editable) next[item.key] = { ...(next[item.key] ?? { mode: 'AUTO', sku: '', price: '', stock: '0', active: true }), ...(price !== '' ? { price } : {}), stock: bulkStock };
      return next;
    });
  };
  async function save() {
    setError('');
    if (!/^[A-Z0-9]{1,24}$/.test(code.trim().toUpperCase())) return setError('Product code may contain letters and numbers only.');
    if (editable.length === 0) return setError('Select at least one new colour and size combination.');
    const variants = editable.map(({ colour, size, key }) => {
      const value = draft(key);
      const pricePaise = value.price.trim() ? rupeesToPaise(value.price) : null;
      return { color: colour.name.trim(), colorCode: colour.code.trim().toUpperCase(), hex: colour.hex, size, skuMode: value.mode, ...(value.mode === 'CUSTOM' ? { sku: value.sku } : {}), pricePaise: typeof pricePaise === 'number' ? pricePaise : null, priceInvalid: pricePaise === 'invalid', quantity: Number(value.stock || 0), isActive: value.active };
    });
    if (variants.some((v) => v.skuMode === 'CUSTOM' && !v.sku?.trim())) return setError('Enter an SKU for every custom SKU variant.');
    if (variants.some((v) => v.priceInvalid)) return setError('Enter a valid selling price.');
    setSaving(true);
    try {
      await onAdd({ productCode: code.trim().toUpperCase(), colours: selected.map((c) => ({ name: c.name.trim(), code: c.code.trim().toUpperCase(), hex: c.hex.toUpperCase() })), sizes, variants: variants.map(({ priceInvalid: _invalid, ...v }) => v) });
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create variants.'); }
    finally { setSaving(false); }
  }
  return (
    <section className="border-cocoa-100 border p-5" aria-label="Bulk variant generation">
      <h4 className="font-display text-2xl">Generate variants</h4>
      <p className="text-cocoa-300 mt-1 text-xs">Choose colours and sizes. SKUs preview as you edit; custom entries stay unchanged when other fields change.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Input label="Product code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <div>
          <Label>Sizes</Label>
          <div className="flex flex-wrap gap-4 pt-3">{SIZE_CODES.map((size) => <label key={size} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={sizes.includes(size)} onChange={(e) => setSizes(e.target.checked ? [...sizes, size] : sizes.filter((x) => x !== size))} />{size}</label>)}</div>
        </div>
      </div>
      <div className="mt-4 space-y-3">{colours.map((c, i) => <div key={i} className="grid gap-3 sm:grid-cols-[1fr_8rem_5rem_auto]">
        <Input label="Colour" value={c.name} onChange={(e) => setColours(colours.map((x, n) => n === i ? { ...x, name: e.target.value, code: x.code === colourCodeFor(x.name) ? colourCodeFor(e.target.value) : x.code } : x))} />
        <Input label="Colour code" value={c.code} onChange={(e) => setColours(colours.map((x, n) => n === i ? { ...x, code: e.target.value.toUpperCase() } : x))} />
        <label className="block"><Label>Swatch</Label><input type="color" value={c.hex} onChange={(e) => setColours(colours.map((x, n) => n === i ? { ...x, hex: e.target.value } : x))} className="border-cocoa-100 h-12 w-full border" /></label>
        <button type="button" disabled={colours.length === 1} onClick={() => setColours(colours.filter((_, n) => n !== i))} className="self-end pb-3 text-xs underline disabled:opacity-40">Remove colour</button>
      </div>)}</div>
      <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={() => setColours([...colours, { name: '', code: '', hex: '#CCCCCC' }])}>Add colour</Button>
      <div className="border-cocoa-100 mt-6 border p-4">
        <h5 className="text-sm font-medium">Bulk price and stock</h5>
        <div className="mt-3 flex flex-wrap items-end gap-3"><div className="w-40"><Input label="Selling price (₹)" value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)} placeholder="Leave unchanged" /></div><div className="w-32"><Input label="Stock quantity" inputMode="numeric" value={bulkStock} onChange={(e) => setBulkStock(e.target.value)} /></div><Button type="button" size="sm" variant="secondary" onClick={applyBulk}>Apply to all rows</Button></div>
      </div>
      <div className="mt-5 overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-xs"><thead><tr className="text-cocoa-300 border-b"><th className="py-2">Colour / size</th><th>SKU</th><th>Price ₹</th><th>Stock</th><th>Active</th><th></th></tr></thead><tbody>{editable.map(({ colour, size, key }) => { const value = draft(key); const base = generated(colour, size); return <tr key={key} className="border-b border-cocoa-100"><td className="py-3">{colour.name} · {size}</td><td><div className="flex items-center gap-2"><select aria-label={`SKU mode for ${colour.name} ${size}`} value={value.mode} onChange={(e) => update(key, { mode: e.target.value as DraftVariant['mode'] })} className={inputCls}><option value="AUTO">Auto</option><option value="CUSTOM">Custom</option></select><input aria-label={`SKU for ${colour.name} ${size}`} value={value.mode === 'AUTO' ? base : value.sku} readOnly={value.mode === 'AUTO'} onChange={(e) => update(key, { sku: e.target.value })} className={inputCls} /><button type="button" title="Copy SKU" onClick={() => void navigator.clipboard.writeText(value.mode === 'AUTO' ? base : value.sku)} className="underline">Copy</button><button type="button" title="Regenerate SKU" onClick={() => update(key, { mode: 'AUTO', sku: '' })} className="underline">↻</button></div></td><td><input aria-label={`Price for ${colour.name} ${size}`} value={value.price} onChange={(e) => update(key, { price: e.target.value })} className={inputCls} /></td><td><input aria-label={`Stock for ${colour.name} ${size}`} type="number" min="0" value={value.stock} onChange={(e) => update(key, { stock: e.target.value })} className={inputCls} /></td><td><input aria-label={`Active for ${colour.name} ${size}`} type="checkbox" checked={value.active} onChange={(e) => update(key, { active: e.target.checked })} /></td><td><button type="button" onClick={() => setRemoved([...removed, key])} className="text-danger underline">Remove</button></td></tr>; })}</tbody></table></div>
      {error && <p role="alert" className="text-danger mt-3 text-sm">{error}</p>}
      <div className="mt-4 flex items-center gap-3"><Button type="button" disabled={saving || editable.length === 0} loading={saving} onClick={() => void save()}>Create {editable.length} variants</Button><span className="text-cocoa-300 text-xs">{editable.length} new combinations</span></div>
    </section>
  );
}
