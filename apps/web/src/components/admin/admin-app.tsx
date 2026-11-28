'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CommercePanel } from '@/components/admin/commerce-panel';
import { ProductsTab } from '@/components/admin/products-tab';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiRequestError, apiFetch } from '@/lib/api';
import { cn } from '@/lib/cn';

export const ADMIN_TOKEN_KEY = 'aureva:admin-token';

export type Call = <T>(path: string, init?: RequestInit) => Promise<T>;

interface LoginResponse {
  admin: { name: string; email: string; role: string };
  tokens: { accessToken: string };
}

/**
 * Admin console. The access token lives in sessionStorage (cleared when the tab closes).
 * Tabs: Products (catalogue management) and Shipping & coupons.
 */
export function AdminApp() {
  const [token, setToken] = useState<string | null>(null);
  const [who, setWho] = useState<string>('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setToken(window.sessionStorage.getItem(ADMIN_TOKEN_KEY));
      setWho(window.sessionStorage.getItem(`${ADMIN_TOKEN_KEY}:who`) ?? '');
    } catch {
      /* no storage */
    }
    setReady(true);
  }, []);

  const logout = useCallback(() => {
    try {
      window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      /* ignore */
    }
    setToken(null);
  }, []);

  if (!ready) return null;
  if (!token) {
    return (
      <Login
        onLogin={(t, name) => {
          try {
            window.sessionStorage.setItem(ADMIN_TOKEN_KEY, t);
            window.sessionStorage.setItem(`${ADMIN_TOKEN_KEY}:who`, name);
          } catch {
            /* ignore */
          }
          setWho(name);
          setToken(t);
        }}
      />
    );
  }
  return <Dashboard token={token} who={who} onLogout={logout} />;
}

function Login({ onLogin }: { onLogin: (token: string, name: string) => void }) {
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setLoading(true);
    setError(undefined);
    try {
      const res = await apiFetch<LoginResponse>('/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email: f.get('email'), password: f.get('password') }),
      });
      onLogin(res.tokens.accessToken, `${res.admin.name} (${res.admin.role})`);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not sign in');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="container-luxe max-w-md py-20">
      <p className="eyebrow">Admin</p>
      <h1 className="mt-3 text-4xl">Sign in</h1>
      <form onSubmit={submit} className="mt-8 space-y-5">
        <Input label="Email" name="email" type="email" autoComplete="username" required />
        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          error={error}
        />
        <Button type="submit" loading={loading} className="w-full">
          Sign in
        </Button>
      </form>
    </section>
  );
}

function Dashboard({ token, who, onLogout }: { token: string; who: string; onLogout: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<'products' | 'commerce'>('products');

  const call = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      try {
        return await apiFetch<T>(path, { ...init, headers: { Authorization: `Bearer ${token}` } });
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          toast.error('Session expired', 'Please sign in again.');
          onLogout();
        }
        throw err;
      }
    },
    [token, onLogout, toast],
  );

  return (
    <section className="container-luxe py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Admin</p>
          <h1 className="mt-2 text-4xl">Dashboard</h1>
          <p className="text-cocoa-300 mt-1 text-xs">Signed in as {who}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onLogout}>
          Sign out
        </Button>
      </div>

      <div
        role="tablist"
        aria-label="Admin sections"
        className="border-cocoa-100 mt-8 flex gap-8 overflow-x-auto border-b [scrollbar-width:none]"
      >
        {(
          [
            ['products', 'Products'],
            ['commerce', 'Shipping & coupons'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              'tracking-luxe -mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 text-[11px] font-medium uppercase transition-colors',
              tab === id
                ? 'border-champagne-400 text-cocoa-700'
                : 'text-cocoa-300 hover:text-cocoa-600 border-transparent',
            )}
          >
            {label}
          </button>
        ))}
        <Link
          href="/admin/reviews"
          className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 -mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent pb-3 text-[11px] font-medium uppercase transition-colors"
        >
          Reviews →
        </Link>
        <Link
          href="/admin/homepage"
          className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 -mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent pb-3 text-[11px] font-medium uppercase transition-colors"
        >
          Homepage Management →
        </Link>
        <Link
          href="/admin/orders"
          className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 -mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent pb-3 text-[11px] font-medium uppercase transition-colors"
        >
          Orders →
        </Link>
      </div>

      {tab === 'products' ? (
        <ProductsTab call={call} token={token} />
      ) : (
        <CommercePanel call={call} />
      )}
    </section>
  );
}
