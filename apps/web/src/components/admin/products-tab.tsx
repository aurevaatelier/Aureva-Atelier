'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminLookups, AdminProductList } from '@aureva/shared';
import type { Call } from '@/components/admin/admin-app';
import { ProductEditor } from '@/components/admin/product-editor';
import {
  FilterChips,
  FilterMenu,
  Pagination,
  ProductResults,
  SearchBox,
  StatusTabs,
  countAdvanced,
  type ProductFilters,
} from '@/components/admin/product-search';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError } from '@/lib/api';

const msg = (e: unknown) => (e instanceof ApiRequestError ? e.message : 'Request failed');
const suggestCode = (name: string) =>
  (name.trim().split(/\s+/)[0] || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 24);
const PAGE_SIZE = 20;

/**
 * Products: a full-width, server-paginated list with search-as-you-type, status tabs and advanced
 * filters. Opening a product shows the (unchanged) editor; the list keeps its search, filters and
 * page for when you come back.
 */
export function ProductsTab({ call, token }: { call: Call; token: string }) {
  const toast = useToast();
  const [list, setList] = useState<AdminProductList | null>(null);
  const [loading, setLoading] = useState(true);
  const [lookups, setLookups] = useState<AdminLookups | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<ProductFilters>({});
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchKey, setSearchKey] = useState(0);
  const inflight = useRef<AbortController | null>(null);

  useEffect(() => {
    call<AdminLookups>('/admin/lookups')
      .then(setLookups)
      .catch((err) => setError(msg(err)));
  }, [call]);

  // One request per search/filter/page change. A newer request cancels the older one, so a slow
  // stale response can never overwrite fresher results.
  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (q) params.set('q', q);
    for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setLoading(true);
    call<AdminProductList>(`/admin/products?${params}`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setList(res);
        setLoading(false);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setLoading(false);
        toast.error('Could not load products', msg(err));
      });
    return () => ctrl.abort();
  }, [call, q, filters, page, reloadKey, toast]);

  const load = useCallback(async () => setReloadKey((k) => k + 1), []);

  /** After any catalogue change: refresh the list and tell the storefront to drop its cache. */
  const changed = useCallback(async () => {
    await load();
    void fetch('/api/revalidate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }, [load, token]);

  const onSearch = useCallback((next: string) => {
    setQ(next);
    setPage(1);
  }, []);
  const patchFilters = useCallback((patch: Partial<ProductFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  }, []);
  const replaceFilters = useCallback((next: ProductFilters) => {
    setFilters(next);
    setPage(1);
  }, []);
  const removeFilter = useCallback(
    (k: keyof ProductFilters) => patchFilters({ [k]: undefined }),
    [patchFilters],
  );
  const edit = useCallback((id: string) => {
    setSelected(id);
    window.scrollTo({ top: 0 });
  }, []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const created = await call<{ id: string }>('/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          name: f.get('name'),
          categoryId: f.get('categoryId'),
          productCode: newCode || undefined,
        }),
      });
      toast.success('Draft created');
      setCreating(false);
      await load();
      setSelected(created.id);
    } catch (err) {
      toast.error('Could not create product', msg(err));
    }
  }

  if (error) return <p className="text-danger mt-8 text-sm">{error}</p>;
  if (!lookups) return <p className="text-cocoa-300 mt-8 text-sm">Loading…</p>;

  if (selected) {
    return (
      <div className="mt-8">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="tracking-luxe text-cocoa-400 hover:text-cocoa-700 mb-6 inline-flex items-center gap-2 text-[11px] font-medium uppercase transition-colors"
        >
          ← All products
        </button>
        <ProductEditor
          key={selected}
          id={selected}
          call={call}
          token={token}
          lookups={lookups}
          onChanged={changed}
        />
      </div>
    );
  }

  const searching = !!q || countAdvanced(filters) > 0;

  return (
    <section aria-label="Products" className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl">Products</h2>
          <p className="text-cocoa-400 mt-1 text-xs">
            {list ? `${list.counts.all} product${list.counts.all === 1 ? '' : 's'}` : ' '}
            {searching && list
              ? ` ${list.counts.all === 1 ? 'matches' : 'match'} your search and filters`
              : ' in the catalogue'}
          </p>
        </div>
        <Button
          size="sm"
          variant={creating ? 'secondary' : 'primary'}
          onClick={() => setCreating((c) => !c)}
        >
          New product
        </Button>
      </div>

      {creating && (
        <form
          onSubmit={create}
          className="border-cocoa-100 bg-ivory-50 mt-5 grid items-start gap-4 border p-5 md:grid-cols-[1fr_1fr_1fr_auto]"
        >
          <Input
            label="Name"
            name="name"
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (!codeEdited) setNewCode(suggestCode(e.target.value));
            }}
            required
          />
          <Input
            label="Product code"
            name="productCode"
            value={newCode}
            onChange={(e) => {
              setNewCode(e.target.value.toUpperCase());
              setCodeEdited(true);
            }}
            hint="Suggested from the product name. Used as the stable SKU prefix."
            required
          />
          <label className="block">
            <span className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] font-medium uppercase">
              Category
            </span>
            <select
              name="categoryId"
              required
              className="border-cocoa-100 bg-ivory-50 h-12 w-full border px-3 text-sm"
            >
              {lookups.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" className="md:mt-[26px] md:h-12">
            Create draft
          </Button>
        </form>
      )}

      <div role="search" className="mt-6 flex gap-3">
        <SearchBox key={searchKey} initial={q} onSearch={onSearch} />
        <FilterMenu filters={filters} lookups={lookups} onApply={replaceFilters} />
      </div>

      <div className="mt-5">
        <StatusTabs filters={filters} counts={list?.counts ?? null} onChange={patchFilters} />
      </div>
      <div className="mt-4 empty:hidden">
        <FilterChips filters={filters} lookups={lookups} onRemove={removeFilter} />
      </div>

      <div className="mt-4">
        {!list ? (
          <p className="text-cocoa-300 py-16 text-center text-sm">Loading products…</p>
        ) : list.items.length === 0 ? (
          <div className="border-cocoa-100 flex flex-col items-center border border-dashed px-6 py-16 text-center">
            <p className="font-display text-2xl">No products found</p>
            <p className="text-cocoa-400 mt-2 max-w-sm text-sm">
              {q ? (
                <>
                  Nothing matches &ldquo;{q}&rdquo;
                  {countAdvanced(filters) ? ' with these filters' : ''}. Try fewer words or another
                  spelling.
                </>
              ) : (
                'No products match these filters.'
              )}
            </p>
            {searching && (
              <Button
                size="sm"
                variant="secondary"
                className="mt-6"
                onClick={() => {
                  setQ('');
                  setSearchKey((k) => k + 1); // remounts the search box, clearing its text
                  replaceFilters({});
                }}
              >
                Clear search and filters
              </Button>
            )}
          </div>
        ) : (
          <>
            <ProductResults items={list.items} busy={loading} onEdit={edit} />
            <Pagination
              page={list.page}
              pageSize={list.pageSize}
              total={list.total}
              onPage={setPage}
            />
          </>
        )}
      </div>
    </section>
  );
}
