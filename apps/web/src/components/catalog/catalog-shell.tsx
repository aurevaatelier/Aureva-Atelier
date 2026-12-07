'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { CatalogFacets, FacetOption } from '@aureva/shared';
import { CloseIcon, SearchIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { cn } from '@/lib/cn';
import { swatchBackground } from '@/lib/catalog';
import { SORT_LABELS, hasActiveFilters, toSearchString, type ListingParams } from '@/lib/listing';

interface ShellProps {
  basePath: string;
  params: ListingParams;
  facets: CatalogFacets;
  total: number;
  /** sort actually applied by the server */
  sort: string;
  defaultSort: string;
  /** facets that make no sense on this page (e.g. category on a category page) */
  hide?: 'category'[];
  searchMode?: boolean;
  children: ReactNode;
}

export function CatalogShell({
  basePath,
  params,
  facets,
  total,
  sort,
  defaultSort,
  hide = [],
  searchMode = false,
  children,
}: ShellProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [drawer, setDrawer] = useState(false);

  /** All state lives in the URL: changing a filter is a navigation (and resets to page 1). */
  function update(patch: Partial<ListingParams>) {
    const next = { ...params, page: 1, ...patch };
    startTransition(() =>
      router.push(`${basePath}${toSearchString(next, defaultSort)}`, { scroll: false }),
    );
  }

  const toggle = (key: 'category' | 'color' | 'size' | 'fabric', value: string) =>
    update({
      [key]: params[key].includes(value)
        ? params[key].filter((v) => v !== value)
        : [...params[key], value],
    });

  const clearAll = () =>
    update({ category: [], color: [], size: [], fabric: [], inStock: false, min: '', max: '' });

  const activeCount =
    params.category.length +
    params.color.length +
    params.size.length +
    params.fabric.length +
    (params.inStock ? 1 : 0) +
    (params.min || params.max ? 1 : 0);

  const labelFor = (opts: FacetOption[], v: string) => opts.find((o) => o.value === v)?.label ?? v;
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...params.category.map((v) => ({
      key: `c-${v}`,
      label: labelFor(facets.categories, v),
      remove: () => toggle('category', v),
    })),
    ...params.color.map((v) => ({
      key: `col-${v}`,
      label: labelFor(facets.colors, v),
      remove: () => toggle('color', v),
    })),
    ...params.size.map((v) => ({
      key: `s-${v}`,
      label: `Size ${v}`,
      remove: () => toggle('size', v),
    })),
    ...params.fabric.map((v) => ({
      key: `f-${v}`,
      label: labelFor(facets.fabrics, v),
      remove: () => toggle('fabric', v),
    })),
    ...(params.inStock
      ? [{ key: 'stock', label: 'In stock', remove: () => update({ inStock: false }) }]
      : []),
    ...(params.min || params.max
      ? [
          {
            key: 'price',
            label: `₹${params.min || '0'} – ${params.max ? `₹${params.max}` : 'any'}`,
            remove: () => update({ min: '', max: '' }),
          },
        ]
      : []),
  ];

  const panel = (
    <FilterPanel facets={facets} params={params} hide={hide} toggle={toggle} update={update} />
  );
  const sortOptions = ['featured', 'newest', 'price_asc', 'price_desc', 'best'];
  if (params.q || sort === 'relevance') sortOptions.unshift('relevance');

  return (
    <div className="container-luxe pb-24">
      {searchMode && <SearchBox initial={params.q} onSearch={(q) => update({ q })} />}

      <div className="border-cocoa-100 flex flex-wrap items-center justify-between gap-4 border-y py-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            className="tracking-luxe text-cocoa-600 border-cocoa-200 hover:border-champagne-400 flex h-10 items-center gap-2 border px-4 text-[11px] font-medium uppercase transition-colors lg:hidden"
          >
            Filters{activeCount > 0 && ` (${activeCount})`}
          </button>
          <p className="text-cocoa-400 text-sm" aria-live="polite">
            {total} {total === 1 ? 'piece' : 'pieces'}
          </p>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <span className="tracking-luxe text-cocoa-400 hidden text-[11px] uppercase sm:inline">
            Sort by
          </span>
          <select
            value={sort}
            onChange={(e) => update({ sort: e.target.value })}
            className="border-cocoa-100 bg-ivory-50 text-cocoa-600 focus:border-champagne-400 h-10 border px-3 text-sm focus:outline-none"
          >
            {sortOptions.map((s) => (
              <option key={s} value={s}>
                {SORT_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {chips.length > 0 && (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-2 py-4">
          {chips.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={c.remove}
                aria-label={`Remove filter ${c.label}`}
                className="bg-ivory-300 text-cocoa-600 hover:bg-champagne-100 flex items-center gap-2 px-3 py-1.5 text-xs transition-colors"
              >
                {c.label}
                <CloseIcon size={10} />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={clearAll}
              className="text-cocoa-400 hover:text-cocoa-700 px-2 text-xs underline underline-offset-4"
            >
              Clear all
            </button>
          </li>
        </ul>
      )}

      <div className="grid gap-10 pt-8 lg:grid-cols-[15rem_1fr] lg:gap-14">
        <aside aria-label="Filters" className="hidden lg:block">
          {panel}
        </aside>
        <div
          className={cn(
            'transition-opacity duration-300',
            pending && 'pointer-events-none opacity-50',
          )}
        >
          {pending && (
            <span className="sr-only" role="status">
              Updating results
            </span>
          )}
          {children}
        </div>
      </div>

      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title="Filters"
        side="left"
        footer={
          <div className="flex gap-3">
            {hasActiveFilters(params) && (
              <Button variant="ghost" className="flex-1" onClick={clearAll}>
                Clear all
              </Button>
            )}
            <Button className="flex-1" onClick={() => setDrawer(false)}>
              Show {total} {total === 1 ? 'piece' : 'pieces'}
            </Button>
          </div>
        }
      >
        {panel}
      </Drawer>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="border-cocoa-100 group border-b py-5 first:pt-0">
      <summary className="tracking-luxe text-cocoa-600 flex cursor-pointer list-none items-center justify-between text-[11px] font-medium uppercase [&::-webkit-details-marker]:hidden">
        {title}
        <span
          aria-hidden
          className="text-champagne-500 text-lg transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

function Check({
  checked,
  onChange,
  label,
  count,
  swatch,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  count?: number;
  swatch?: string;
}) {
  return (
    <label className="text-cocoa-500 hover:text-cocoa-700 flex cursor-pointer items-center gap-3 py-1.5 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="accent-cocoa-500 size-4"
      />
      {swatch && (
        <span
          aria-hidden
          className="border-cocoa-100 size-4 rounded-full border"
          style={{ background: swatch }}
        />
      )}
      <span className="flex-1">{label}</span>
      {count !== undefined && <span className="text-cocoa-300 text-xs">{count}</span>}
    </label>
  );
}

function FilterPanel({
  facets,
  params,
  hide,
  toggle,
  update,
}: {
  facets: CatalogFacets;
  params: ListingParams;
  hide: 'category'[];
  toggle: (k: 'category' | 'color' | 'size' | 'fabric', v: string) => void;
  update: (p: Partial<ListingParams>) => void;
}) {
  const [min, setMin] = useState(params.min);
  const [max, setMax] = useState(params.max);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    setMin(params.min);
    setMax(params.max);
  }, [params.min, params.max]);

  // Debounce price typing so we navigate once the user pauses.
  function schedule(nextMin: string, nextMax: string) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => update({ min: nextMin, max: nextMax }), 700);
  }
  const clean = (v: string) => v.replace(/\D/g, '').slice(0, 7);
  const priced = facets.price.min !== null;

  return (
    <div>
      <Group title="Availability">
        <Check
          checked={params.inStock}
          onChange={() => update({ inStock: !params.inStock })}
          label="In stock only"
          count={facets.inStockCount}
        />
      </Group>

      {!hide.includes('category') && facets.categories.length > 0 && (
        <Group title="Category">
          {facets.categories.map((o) => (
            <Check
              key={o.value}
              label={o.label}
              count={o.count}
              checked={params.category.includes(o.value)}
              onChange={() => toggle('category', o.value)}
            />
          ))}
        </Group>
      )}

      {facets.colors.length > 0 && (
        <Group title="Colour">
          {facets.colors.map((o) => (
            <Check
              key={o.value}
              label={o.label}
              count={o.count}
              swatch={swatchBackground({ hex: o.hex ?? '#ccc', hexEnd: o.hexEnd ?? null })}
              checked={params.color.includes(o.value)}
              onChange={() => toggle('color', o.value)}
            />
          ))}
        </Group>
      )}

      {facets.sizes.length > 0 && (
        <Group title="Size">
          <div className="flex flex-wrap gap-2">
            {facets.sizes.map((o) => {
              const on = params.size.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle('size', o.value)}
                  className={cn(
                    'h-10 min-w-12 border px-3 text-xs transition-colors',
                    on
                      ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                      : 'border-cocoa-100 text-cocoa-500 hover:border-champagne-400',
                  )}
                >
                  {o.label}
                  <span className="ml-1.5 text-[10px] opacity-60">{o.count}</span>
                </button>
              );
            })}
          </div>
        </Group>
      )}

      {facets.fabrics.length > 0 && (
        <Group title="Fabric">
          {facets.fabrics.map((o) => (
            <Check
              key={o.value}
              label={o.label}
              count={o.count}
              checked={params.fabric.includes(o.value)}
              onChange={() => toggle('fabric', o.value)}
            />
          ))}
        </Group>
      )}

      <Group title="Price">
        <div className="flex items-center gap-2">
          <label className="flex-1">
            <span className="sr-only">Minimum price in rupees</span>
            <input
              inputMode="numeric"
              placeholder="Min ₹"
              value={min}
              disabled={!priced && !params.min && !params.max}
              onChange={(e) => {
                const v = clean(e.target.value);
                setMin(v);
                schedule(v, max);
              }}
              className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-10 w-full border px-3 text-sm focus:outline-none disabled:opacity-50"
            />
          </label>
          <span aria-hidden className="text-cocoa-300">
            –
          </span>
          <label className="flex-1">
            <span className="sr-only">Maximum price in rupees</span>
            <input
              inputMode="numeric"
              placeholder="Max ₹"
              value={max}
              disabled={!priced && !params.min && !params.max}
              onChange={(e) => {
                const v = clean(e.target.value);
                setMax(v);
                schedule(min, v);
              }}
              className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-10 w-full border px-3 text-sm focus:outline-none disabled:opacity-50"
            />
          </label>
        </div>
        <p className="text-cocoa-300 mt-2 text-xs">
          {priced
            ? `Ranges from ₹${Math.floor(facets.price.min! / 100)} to ₹${Math.ceil(facets.price.max! / 100)}`
            : 'Prices have not been announced yet.'}
        </p>
      </Group>
    </div>
  );
}

/** Debounced search field for the search results page. */
function SearchBox({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const timer = useRef<number | undefined>(undefined);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onSearch(value.trim()), 450);
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        window.clearTimeout(timer.current);
        onSearch(value.trim());
      }}
      className="border-cocoa-200 focus-within:border-champagne-400 mb-8 flex items-center gap-3 border-b py-3 transition-colors"
    >
      <SearchIcon size={22} className="text-champagne-500 shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search by name, colour or description"
        aria-label="Search the collection"
        className="font-display text-cocoa-600 placeholder:text-cocoa-200 w-full bg-transparent text-2xl focus:outline-none sm:text-3xl"
      />
    </form>
  );
}
