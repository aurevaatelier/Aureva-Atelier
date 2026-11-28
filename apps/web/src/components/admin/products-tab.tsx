'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminLookups, AdminProduct } from '@aureva/shared';
import type { Call } from '@/components/admin/admin-app';
import { ProductEditor } from '@/components/admin/product-editor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError } from '@/lib/api';
import { cn } from '@/lib/cn';

const msg = (e: unknown) => (e instanceof ApiRequestError ? e.message : 'Request failed');
const suggestCode = (name: string) => (name.trim().split(/\s+/)[0] || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 24);

export function ProductsTab({ call, token }: { call: Call; token: string }) {
  const toast = useToast();
  const [products, setProducts] = useState<AdminProduct[] | null>(null);
  const [lookups, setLookups] = useState<AdminLookups | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    try {
      const [p, l] = await Promise.all([
        call<{ items: AdminProduct[] }>(`/admin/products${search ? `?q=${encodeURIComponent(search)}` : ''}`),
        call<AdminLookups>('/admin/lookups'),
      ]);
      setProducts(p.items);
      setLookups(l);
    } catch (err) {
      setError(msg(err));
    }
  }, [call, search]);

  useEffect(() => {
    void load();
  }, [load]);

  /** After any catalogue change: refresh the list and tell the storefront to drop its cache. */
  const changed = useCallback(async () => {
    await load();
    void fetch('/api/revalidate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }, [load, token]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const created = await call<{ id: string }>('/admin/products', {
        method: 'POST',
        body: JSON.stringify({ name: f.get('name'), categoryId: f.get('categoryId'), productCode: newCode || undefined }),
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
  if (!products || !lookups) return <p className="text-cocoa-300 mt-8 text-sm">Loading…</p>;

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[18rem_1fr]">
      <aside aria-label="Products">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl">Products</h2>
          <Button size="sm" variant="secondary" onClick={() => setCreating((c) => !c)}>
            New product
          </Button>
        </div>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(searchText.trim()); }}>
          <Input label="Search name, SKU, colour or size" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
          <Button type="submit" size="sm" variant="secondary" className="mt-6">Search</Button>
        </form>
        {creating && (
          <form
            onSubmit={create}
            className="border-cocoa-100 bg-ivory-50 mt-4 space-y-4 border p-4"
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
              onChange={(e) => { setNewCode(e.target.value.toUpperCase()); setCodeEdited(true); }}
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
            <Button type="submit" size="sm">
              Create draft
            </Button>
          </form>
        )}
        <ul className="divide-cocoa-100 border-cocoa-100 mt-4 divide-y border-y">
          {products.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setSelected(p.id)}
                aria-current={selected === p.id}
                className={cn(
                  'flex w-full items-center justify-between gap-3 px-2 py-3 text-left text-sm transition-colors',
                  selected === p.id ? 'bg-ivory-200' : 'hover:bg-ivory-100',
                )}
              >
                <span className="font-display text-cocoa-600 text-lg">{p.name}</span>
                <span
                  className={cn(
                    'tracking-luxe text-[10px] uppercase',
                    p.status === 'ACTIVE' ? 'text-success' : 'text-cocoa-300',
                  )}
                >
                  {p.status === 'ACTIVE' ? 'Published' : 'Draft'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div>
        {selected ? (
          <ProductEditor
            key={selected}
            id={selected}
            call={call}
            token={token}
            lookups={lookups}
            onChanged={changed}
          />
        ) : (
          <p className="text-cocoa-400 text-sm">
            Select a product to edit it, or create a new draft.
          </p>
        )}
      </div>
    </div>
  );
}
