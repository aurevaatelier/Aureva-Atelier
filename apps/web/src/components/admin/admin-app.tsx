'use client';

import { useCallback, useState } from 'react';
import { CommercePanel } from '@/components/admin/commerce-panel';
import { ProductsTab } from '@/components/admin/products-tab';
import { AdminShell } from '@/components/admin/admin-shell';
import { adminFetch, getAdminToken, useAdminSession } from '@/lib/admin-session';
import { cn } from '@/lib/cn';

export type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Admin console home (catalogue and shipping & coupons). Sign-in, two-factor and session handling
 * live in AdminShell / lib/admin-session: the access token is kept in memory only.
 */
export function AdminApp() {
  return (
    <AdminShell title="Dashboard">
      {(admin) => <Home permissions={admin.permissions} />}
    </AdminShell>
  );
}

function Home({ permissions }: { permissions: string[] }) {
  const session = useAdminSession();
  const token = session.status === 'authed' ? (getAdminToken() ?? '') : '';
  const canProducts = permissions.includes('products.read');
  const canCommerce = permissions.includes('settings.read');
  const [tab, setTab] = useState<'products' | 'commerce'>(canProducts ? 'products' : 'commerce');
  const call = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => adminFetch<T>(path, init), []);

  if (!canProducts && !canCommerce) {
    return <p className="text-cocoa-500 text-sm">Use the sections above to open your work area.</p>;
  }
  return (
    <>
      {canProducts && canCommerce && (
        <div role="tablist" aria-label="Catalogue sections" className="border-cocoa-100 mb-8 flex gap-8 border-b">
          {([['products', 'Products'], ['commerce', 'Shipping & coupons']] as const).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'tracking-luxe -mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 text-[11px] font-medium uppercase transition-colors',
                tab === id ? 'border-champagne-400 text-cocoa-700' : 'text-cocoa-300 hover:text-cocoa-600 border-transparent',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {tab === 'products' && canProducts ? <ProductsTab call={call} token={token} /> : <CommercePanel call={call} />}
    </>
  );
}
