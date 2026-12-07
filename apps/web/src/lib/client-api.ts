'use client';

import type { ApiError } from '@aureva/shared';
import { apiBaseUrl, ApiRequestError } from './api';
import { resilientFetch } from './resilient-fetch';

const AUTH_KEY = 'aureva:auth';
const CART_KEY = 'aureva:cart-token';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}
interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

type Listener = () => void;
const listeners = new Set<Listener>();
export const onAuthChange = (fn: Listener) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const notify = () => listeners.forEach((fn) => fn());

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: stay in memory only */
  }
}

export const getAuth = () => read<StoredAuth>(AUTH_KEY);
export function setAuth(auth: StoredAuth | null) {
  write(AUTH_KEY, auth);
  notify();
}
export const getCartToken = () => read<string>(CART_KEY);
export const setCartToken = (t: string | null) => write(CART_KEY, t);

let refreshing: Promise<boolean> | null = null;

/** Rotates the refresh token. Single-flight so parallel 401s trigger only one refresh. */
function refreshTokens(): Promise<boolean> {
  refreshing ??= (async () => {
    const auth = getAuth();
    if (!auth) return false;
    try {
      const res = await resilientFetch(`${apiBaseUrl()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: auth.refreshToken }),
      });
      if (!res.ok) {
        // Only a rejected token ends the session; a server hiccup must not sign anyone out.
        if ([400, 401, 403].includes(res.status)) setAuth(null);
        return false;
      }
      const t = (await res.json()) as { accessToken: string; refreshToken: string };
      setAuth({ ...auth, ...t });
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * Browser-side API call. Adds the customer's bearer token and the guest cart token, and retries
 * once after a silent token refresh. Throws ApiRequestError (with .body.code / .body.details).
 */
export async function clientFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const send = () => {
    const auth = getAuth();
    const cart = getCartToken();
    return resilientFetch(`${apiBaseUrl()}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(auth && { Authorization: `Bearer ${auth.accessToken}` }),
        ...(cart && { 'X-Cart-Token': cart }),
        ...init.headers,
      },
    });
  };

  let res = await send();
  if (res.status === 401 && getAuth() && (await refreshTokens())) res = await send();
  if (!res.ok) {
    throw new ApiRequestError(res.status, (await res.json().catch(() => null)) as ApiError | null);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Human-readable message from any thrown error. */
export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.') {
  return err instanceof ApiRequestError || err instanceof Error
    ? err.message || fallback
    : fallback;
}
export { ApiRequestError };
