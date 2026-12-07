'use client';

import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/admin-shell';
import { adminFetch, getAdminToken } from '@/lib/admin-session';
import { API_URL, ApiRequestError } from '@/lib/api';

export type AdminCall = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Signed-in frame for admin pages that need a request helper (sign-in is /admin/login). */
export function AdminGate({
  title,
  children,
  requires,
}: {
  title: string;
  requires?: string;
  children: (call: AdminCall, token: string) => ReactNode;
}) {
  return (
    <AdminShell title={title} requires={requires}>
      {() => <>{children(adminFetch, getAdminToken() ?? '')}</>}
    </AdminShell>
  );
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
