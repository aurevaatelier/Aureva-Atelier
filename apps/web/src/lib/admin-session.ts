'use client';

import { ApiUnavailableError } from './resilient-fetch';
import { useEffect, useState } from 'react';
import { ApiRequestError, apiFetch } from './api';

export interface AdminInfo {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
}

interface SessionResponse {
  admin: AdminInfo;
  accessToken: string;
  expiresIn?: number;
  recoveryCodesLeft?: number;
}

/*
 * The admin session lives in memory only. The short-lived access token is never written to
 * localStorage or sessionStorage; the long-lived refresh token is an HttpOnly cookie the page cannot
 * read. After a reload the session is restored by calling /admin-auth/refresh (cookie + CSRF header).
 */
let accessToken: string | null = null;
let admin: AdminInfo | null = null;
let restoring: Promise<boolean> | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export const getAdminToken = () => accessToken;
export const getAdmin = () => admin;
export const can = (permission: string) => !!admin?.permissions.includes(permission);

let timer: ReturnType<typeof setTimeout> | undefined;

export function adoptSession(res: SessionResponse) {
  accessToken = res.accessToken;
  admin = res.admin;
  // Renew quietly before the short-lived access token expires, so uploads and long forms keep working.
  clearTimeout(timer);
  timer = setTimeout(() => void refreshSession(), Math.max(((res.expiresIn ?? 900) * 0.8) * 1000, 30_000));
  notify();
}

function clearSession() {
  clearTimeout(timer);
  accessToken = null;
  admin = null;
  notify();
}

const csrfToken = () =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith('aureva_admin_csrf='))
    ?.split('=')[1] ?? '';

/** Exchanges the refresh cookie for a new access token. Single-flight. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await apiFetch<SessionResponse>('/admin-auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRF-Token': decodeURIComponent(csrfToken()) },
      });
      adoptSession(res);
      return true;
    } catch (err) {
      // An unreachable server is not a sign-out: keep the session and let the next call retry.
      if (!(err instanceof ApiUnavailableError)) clearSession();
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Restores the session after a page load, once. */
export function restoreSession(): Promise<boolean> {
  if (accessToken) return Promise.resolve(true);
  restoring ??= refreshSession().finally(() => {
    restoring = null;
  });
  return restoring;
}

/** Calls the API as the signed-in admin; a 401 triggers one silent refresh and retry. */
export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const run = () =>
    apiFetch<T>(path, {
      ...init,
      credentials: 'include',
      headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers as Record<string, string>) },
    });
  try {
    return await run();
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 401 && (await refreshSession())) return run();
    throw e;
  }
}

export async function signOut(): Promise<void> {
  try {
    await apiFetch('/admin-auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': decodeURIComponent(csrfToken()) },
    });
  } catch {
    /* the server session may already be gone */
  }
  clearSession();
}

/** True when the API says a recent password + authenticator check is needed. */
export const needsReauth = (e: unknown) =>
  e instanceof ApiRequestError &&
  e.status === 403 &&
  (e.body as { code?: string; message?: unknown } | null)?.code === 'REAUTH_REQUIRED';

export type SessionState = { status: 'loading' } | { status: 'anon' } | { status: 'authed'; admin: AdminInfo };

export function useAdminSession(): SessionState {
  const [, force] = useState(0);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    void restoreSession().finally(() => setRestored(true));
    return () => {
      listeners.delete(fn);
    };
  }, []);
  if (admin && accessToken) return { status: 'authed', admin };
  return restored ? { status: 'anon' } : { status: 'loading' };
}
