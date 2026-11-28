'use client';

/* eslint-disable @next/next/no-img-element -- small admin thumbnails (local paths or Cloudinary) */
import { memo, useEffect, useId, useRef, useState } from 'react';
import type { AdminLookups, AdminProductList, AdminProductListItem } from '@aureva/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

/*
 * Building blocks of the admin product list: search box, status tabs, advanced filter panel,
 * active filter chips, the results (table on desktop, cards on phones) and pagination. Each is
 * memoised and gets only what it shows, so typing in the search box never re-renders the table.
 */

export interface ProductFilters {
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  stock?: 'in' | 'out';
  categoryId?: string;
  collectionId?: string;
  color?: string;
  size?: string;
}

export const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Published',
  DRAFT: 'Draft',
  ARCHIVED: 'Archived',
};

const fieldLabel = 'tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase';
const selectCls =
  'border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 focus:ring-champagne-400 h-11 w-full border px-3 text-sm focus:outline-none focus:ring-1';

// ───────────── search ─────────────

/**
 * Search as you type: the text lives here, and the list is only told after a 300 ms pause
 * (Enter searches at once, Escape clears).
 */
export const SearchBox = memo(function SearchBox({
  initial,
  onSearch,
}: {
  initial: string;
  onSearch: (q: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef(initial.trim());

  useEffect(() => {
    const q = text.trim();
    if (q === sent.current) return;
    const t = window.setTimeout(() => {
      sent.current = q;
      onSearch(q);
    }, 300);
    return () => window.clearTimeout(t);
  }, [text, onSearch]);

  function now(q: string) {
    sent.current = q.trim();
    onSearch(sent.current);
  }

  return (
    <div className="relative min-w-0 flex-1">
      <label htmlFor={id} className="sr-only">
        Search products
      </label>
      <svg
        aria-hidden
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        className="text-cocoa-300 pointer-events-none absolute left-4 top-1/2 -translate-y-1/2"
      >
        <circle cx="8.5" cy="8.5" r="5.75" stroke="currentColor" strokeWidth="1.4" />
        <path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      <input
        ref={input}
        id={id}
        type="search"
        value={text}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search products, SKU, colour or size..."
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            now(text);
          } else if (e.key === 'Escape' && text) {
            e.preventDefault();
            setText('');
            now('');
          }
        }}
        className={cn(
          'border-cocoa-100 bg-ivory-50 text-cocoa-700 placeholder:text-cocoa-300 h-14 w-full border pl-12 pr-12 text-[15px] shadow-[0_1px_2px_rgba(104,78,56,0.04)]',
          'focus:border-champagne-400 focus:ring-champagne-200 transition-[border-color,box-shadow,background-color] focus:bg-white focus:outline-none focus:ring-4',
          '[&::-webkit-search-cancel-button]:hidden',
        )}
      />
      {text && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setText('');
            now('');
            input.current?.focus();
          }}
          className="text-cocoa-300 hover:text-cocoa-600 hover:bg-ivory-200 absolute right-3 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
      )}
    </div>
  );
});

// ───────────── tabs ─────────────

type TabId = 'all' | 'published' | 'drafts' | 'out';
const TABS: [TabId, string, Partial<ProductFilters>][] = [
  ['all', 'All Products', { status: undefined, stock: undefined }],
  ['published', 'Published', { status: 'ACTIVE', stock: undefined }],
  ['drafts', 'Drafts', { status: 'DRAFT', stock: undefined }],
  ['out', 'Out of Stock', { status: undefined, stock: 'out' }],
];

function activeTab(f: ProductFilters): TabId | null {
  if (!f.status && !f.stock) return 'all';
  if (f.status === 'ACTIVE' && !f.stock) return 'published';
  if (f.status === 'DRAFT' && !f.stock) return 'drafts';
  if (!f.status && f.stock === 'out') return 'out';
  return null; // a combination set in the advanced filters
}

export const StatusTabs = memo(function StatusTabs({
  filters,
  counts,
  onChange,
}: {
  filters: ProductFilters;
  counts: AdminProductList['counts'] | null;
  onChange: (patch: Partial<ProductFilters>) => void;
}) {
  const current = activeTab(filters);
  const n = (id: TabId) =>
    counts &&
    { all: counts.all, published: counts.published, drafts: counts.drafts, out: counts.outOfStock }[
      id
    ];
  return (
    <div
      role="group"
      aria-label="Filter by status"
      className="border-cocoa-100 -mx-1 flex gap-1 overflow-x-auto border-b px-1 [scrollbar-width:none]"
    >
      {TABS.map(([id, label, patch]) => (
        <button
          key={id}
          type="button"
          aria-pressed={current === id}
          onClick={() => onChange(patch)}
          className={cn(
            'tracking-luxe -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 pb-3 pt-1 text-[11px] font-medium uppercase transition-colors',
            current === id
              ? 'border-champagne-400 text-cocoa-700'
              : 'text-cocoa-300 hover:text-cocoa-600 border-transparent',
          )}
        >
          {label}
          {n(id) != null && (
            <span
              className={cn(
                'min-w-6 rounded-full px-1.5 py-0.5 text-center text-[10px] tabular-nums tracking-normal',
                current === id ? 'bg-cocoa-600 text-ivory-50' : 'bg-ivory-300 text-cocoa-500',
              )}
            >
              {n(id)}
            </span>
          )}
        </button>
      ))}
    </div>
  );
});

// ───────────── advanced filters ─────────────

const ADVANCED: (keyof ProductFilters)[] = [
  'collectionId',
  'categoryId',
  'status',
  'color',
  'size',
  'stock',
];

/**
 * Filters shown as chips (and counted on the Filters button). Status and stock only count when no
 * tab already shows them (e.g. "Published" + "Out of stock" together).
 */
export const countAdvanced = (f: ProductFilters) =>
  (['collectionId', 'categoryId', 'color', 'size'] as const).filter((k) => f[k] !== undefined)
    .length + (activeTab(f) === null ? Number(!!f.status) + Number(!!f.stock) : 0);

/**
 * "Filters" button with a compact panel (a dropdown on desktop, full width on phones). Changes are
 * drafted in the panel and only applied with "Apply filters".
 */
export function FilterMenu({
  filters,
  lookups,
  onApply,
}: {
  filters: ProductFilters;
  lookups: AdminLookups;
  onApply: (next: ProductFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ProductFilters>(filters);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const active = countAdvanced(filters);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const set = (k: keyof ProductFilters, v: string) =>
    setDraft((d) => ({ ...d, [k]: v || undefined }));
  const select = (
    k: keyof ProductFilters,
    label: string,
    options: [string, string][],
    any = 'Any',
  ) => (
    <label className="block">
      <span className={fieldLabel}>{label}</span>
      <select value={draft[k] ?? ''} onChange={(e) => set(k, e.target.value)} className={selectCls}>
        <option value="">{any}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setDraft(filters);
          setOpen((o) => !o);
        }}
        className={cn(
          'border-cocoa-100 bg-ivory-50 text-cocoa-600 hover:border-cocoa-300 tracking-luxe inline-flex h-14 items-center gap-2.5 border px-5 text-[11px] font-medium uppercase transition-colors',
          (open || active > 0) && 'border-cocoa-400',
        )}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M2 4h12M4.5 8h7M7 12h2"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
        Filters
        {active > 0 && (
          <span className="bg-champagne-400 text-cocoa-800 flex size-5 items-center justify-center rounded-full text-[10px] tracking-normal">
            {active}
          </span>
        )}
      </button>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Filter products"
          className="border-cocoa-100 bg-ivory-50 shadow-lift fixed inset-x-4 top-1/2 z-40 max-h-[85dvh] -translate-y-1/2 overflow-y-auto border p-5 sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-[34rem] sm:translate-y-0"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {select(
              'collectionId',
              'Collection',
              lookups.collections.map((c) => [c.id, c.name]),
              'All collections',
            )}
            {select(
              'categoryId',
              'Category',
              lookups.categories.map((c) => [c.id, c.name]),
              'All categories',
            )}
            {select(
              'status',
              'Publication status',
              Object.entries(STATUS_LABEL) as [string, string][],
            )}
            {select('stock', 'Stock availability', [
              ['in', 'In stock'],
              ['out', 'Out of stock'],
            ])}
            {select(
              'color',
              'Colour',
              (lookups.variantOptions?.colors ?? []).map((c) => [c, c]),
              'All colours',
            )}
            {select(
              'size',
              'Size',
              (lookups.variantOptions?.sizes ?? []).map((s) => [s, s]),
              'All sizes',
            )}
          </div>
          <div className="border-cocoa-100 mt-5 flex items-center justify-between gap-3 border-t pt-4">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const cleared = Object.fromEntries(ADVANCED.map((k) => [k, undefined]));
                setDraft(cleared);
                onApply(cleared);
                setOpen(false);
              }}
            >
              Clear filters
            </Button>
            <Button
              size="sm"
              onClick={() => {
                onApply(draft);
                setOpen(false);
              }}
            >
              Apply filters
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Removable chips for the advanced filters in use (the status tabs show their own state). */
export const FilterChips = memo(function FilterChips({
  filters,
  lookups,
  onRemove,
}: {
  filters: ProductFilters;
  lookups: AdminLookups;
  onRemove: (k: keyof ProductFilters) => void;
}) {
  const chips: [keyof ProductFilters, string][] = [];
  const name = (list: { id: string; name: string }[], id?: string) =>
    list.find((x) => x.id === id)?.name ?? 'Unknown';
  if (filters.collectionId)
    chips.push(['collectionId', `Collection: ${name(lookups.collections, filters.collectionId)}`]);
  if (filters.categoryId)
    chips.push(['categoryId', `Category: ${name(lookups.categories, filters.categoryId)}`]);
  if (filters.color) chips.push(['color', `Colour: ${filters.color}`]);
  if (filters.size) chips.push(['size', `Size: ${filters.size}`]);
  if (activeTab(filters) === null) {
    if (filters.status) chips.push(['status', `Status: ${STATUS_LABEL[filters.status]}`]);
    if (filters.stock) chips.push(['stock', filters.stock === 'in' ? 'In stock' : 'Out of stock']);
  }
  if (!chips.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Active filters">
      {chips.map(([k, label]) => (
        <li key={k}>
          <button
            type="button"
            onClick={() => onRemove(k)}
            aria-label={`Remove filter ${label}`}
            className="bg-ivory-200 text-cocoa-600 hover:bg-ivory-300 inline-flex h-8 items-center gap-2 rounded-full pl-3 pr-2.5 text-xs transition-colors"
          >
            {label}
            <svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden>
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
});

// ───────────── results ─────────────

const STOCK: Record<AdminProductListItem['stock']['status'], [string, string]> = {
  in: ['In stock', 'bg-success/10 text-success'],
  low: ['Low stock', 'bg-champagne-100 text-champagne-600'],
  out: ['Out of stock', 'bg-danger/10 text-danger'],
};
const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'text-success',
  DRAFT: 'text-cocoa-400',
  ARCHIVED: 'text-cocoa-300',
};

function StockBadge({ s }: { s: AdminProductListItem['stock'] }) {
  const [label, tone] = STOCK[s.status];
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px]',
        tone,
      )}
    >
      {label}
      {s.status !== 'out' && <span className="ml-1 tabular-nums opacity-80">· {s.available}</span>}
    </span>
  );
}

function StatusLabel({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'tracking-luxe inline-flex items-center gap-1.5 text-[10px] font-medium uppercase',
        STATUS_TONE[status],
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

function variantSummary(p: AdminProductListItem) {
  const colors = [...new Set(p.variants.map((v) => v.color).filter(Boolean))];
  const sizes = [...new Set(p.variants.map((v) => v.size).filter(Boolean))];
  return {
    count: `${p.variants.length} variant${p.variants.length === 1 ? '' : 's'}`,
    detail: [
      colors.length ? `${colors.length} colour${colors.length === 1 ? '' : 's'}` : null,
      sizes.length ? sizes.join(', ') : null,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

function Thumb({ p }: { p: AdminProductListItem }) {
  return (
    <span className="bg-ivory-300 relative block h-14 w-11 shrink-0 overflow-hidden">
      {p.imageUrl && (
        <img
          src={p.imageUrl}
          alt=""
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  );
}

const dash = <span className="text-cocoa-200">—</span>;

export const ProductResults = memo(function ProductResults({
  items,
  busy,
  onEdit,
}: {
  items: AdminProductListItem[];
  busy: boolean;
  onEdit: (id: string) => void;
}) {
  return (
    <div
      aria-busy={busy}
      className={cn('transition-opacity', busy && 'pointer-events-none opacity-60')}
    >
      {/* Desktop: table */}
      <table className="hidden w-full text-left text-sm md:table" data-testid="product-table">
        <thead>
          <tr className="border-cocoa-100 tracking-luxe text-cocoa-400 border-b text-[10px] uppercase">
            <th scope="col" className="py-3 pr-4 font-medium">
              Product
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Collection
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Category
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Variants
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Stock
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Status
            </th>
            <th scope="col" className="py-3 pl-4 text-right font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-cocoa-100 divide-y">
          {items.map((p) => {
            const v = variantSummary(p);
            return (
              <tr
                key={p.id}
                className="hover:bg-ivory-100/70 group cursor-pointer transition-colors"
                onClick={() => onEdit(p.id)}
              >
                <td className="py-3 pr-4">
                  <span className="flex items-center gap-4">
                    <Thumb p={p} />
                    <span className="min-w-0">
                      <span className="font-display text-cocoa-700 block truncate text-lg leading-snug">
                        {p.name}
                      </span>
                      {p.productCode && (
                        <span className="text-cocoa-300 block text-[11px] tracking-wide">
                          {p.productCode}
                        </span>
                      )}
                    </span>
                  </span>
                </td>
                <td className="text-cocoa-500 px-4 py-3">
                  {p.collections.length ? p.collections.map((c) => c.name).join(', ') : dash}
                </td>
                <td className="text-cocoa-500 px-4 py-3">{p.category?.name ?? dash}</td>
                <td className="px-4 py-3">
                  <span className="text-cocoa-600 block">{v.count}</span>
                  {v.detail && <span className="text-cocoa-300 block text-xs">{v.detail}</span>}
                </td>
                <td className="px-4 py-3">
                  <StockBadge s={p.stock} />
                </td>
                <td className="px-4 py-3">
                  <StatusLabel status={p.status} />
                </td>
                <td className="py-3 pl-4 text-right">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Edit ${p.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(p.id);
                    }}
                  >
                    Edit
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Phones: cards */}
      <ul className="space-y-3 md:hidden" data-testid="product-cards">
        {items.map((p) => {
          const v = variantSummary(p);
          return (
            <li key={p.id} className="border-cocoa-100 bg-ivory-50 border p-4">
              <div className="flex gap-4">
                <Thumb p={p} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-display text-cocoa-700 text-lg leading-snug">{p.name}</p>
                    <StatusLabel status={p.status} />
                  </div>
                  <p className="text-cocoa-400 mt-1 text-xs">
                    {[p.category?.name, p.collections.map((c) => c.name).join(', ')]
                      .filter(Boolean)
                      .join(' · ') || 'No category'}
                  </p>
                  <p className="text-cocoa-400 mt-0.5 text-xs">
                    {v.count}
                    {v.detail ? ` · ${v.detail}` : ''}
                  </p>
                </div>
              </div>
              <div className="border-cocoa-100 mt-3 flex items-center justify-between border-t pt-3">
                <StockBadge s={p.stock} />
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Edit ${p.name}`}
                  onClick={() => onEdit(p.id)}
                >
                  Edit
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
});

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  if (!total) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav
      aria-label="Product pages"
      className="border-cocoa-100 mt-2 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
    >
      <p className="text-cocoa-400 text-xs" aria-live="polite">
        Showing <span className="text-cocoa-600 tabular-nums">{from}</span>–
        <span className="text-cocoa-600 tabular-nums">{to}</span> of{' '}
        <span className="text-cocoa-600 tabular-nums">{total}</span>
      </p>
      {last > 1 && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            ← Previous
          </Button>
          <span className="text-cocoa-400 text-xs tabular-nums">
            Page {page} of {last}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={page >= last}
            onClick={() => onPage(page + 1)}
          >
            Next →
          </Button>
        </div>
      )}
    </nav>
  );
}
