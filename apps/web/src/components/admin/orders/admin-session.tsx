'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ADMIN_TOKEN_KEY } from '@/components/admin/admin-app';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { API_URL, ApiRequestError, apiFetch } from '@/lib/api';

export type AdminCall = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Same sign-in as the main admin console: the token lives in sessionStorage. */
export function AdminGate({
  title,
  children,
}: {
  title: string;
  children: (call: AdminCall, token: string) => ReactNode;
}) {
  const toast = useToast();
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    try {
      setToken(window.sessionStorage.getItem(ADMIN_TOKEN_KEY));
    } catch {
      setToken(null);
    }
  }, []);

  const call = useCallback<AdminCall>(
    async (path, init) => {
      try {
        return await apiFetch(path, {
          ...init,
          headers: { Authorization: `Bearer ${token}`, ...init?.headers },
        });
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          toast.error('Session expired', 'Please sign in again.');
          try {
            window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
          } catch {
            /* ignore */
          }
          setToken(null);
        }
        throw err;
      }
    },
    [token, toast],
  );

  if (token === undefined) return null;
  if (!token) {
    return (
      <section className="container-luxe max-w-md py-20">
        <p className="eyebrow">Admin</p>
        <h1 className="mt-3 text-4xl">{title}</h1>
        <p className="text-cocoa-400 mt-4 text-sm">Please sign in to the admin console first.</p>
        <Link href="/admin" className="mt-6 inline-block">
          <Button>Go to sign in</Button>
        </Link>
      </section>
    );
  }
  return <>{children(call, token)}</>;
}

/** Downloads a protected file (CSV) by fetching it with the bearer token. */
export async function downloadWithAuth(path: string, token: string, filename: string) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new ApiRequestError(res.status, await res.json().catch(() => null));
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const apiMessage = (err: unknown, fallback = 'Something went wrong') =>
  err instanceof Error && err.message ? err.message : fallback;
