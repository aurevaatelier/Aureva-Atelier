'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthTokens } from '@aureva/shared';
import {
  clientFetch,
  getAuth,
  onAuthChange,
  setAuth,
  setCartToken,
  type AuthUser,
} from '@/lib/client-api';
import { rememberLinkedOrders } from '@/lib/guest-orders';

interface AuthApi {
  user: AuthUser | null;
  /** false until localStorage has been read (avoids a signed-out flash) */
  ready: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    phone?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthApi | null>(null);

interface AuthResponse {
  user: AuthUser;
  tokens: AuthTokens;
  /** guest orders the server linked to the account at this sign-in (verified e-mail only) */
  linkedOrders?: number;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const sync = () => setUser(getAuth()?.user ?? null);
    sync();
    setReady(true);
    return onAuthChange(sync);
  }, []);

  const accept = useCallback((res: AuthResponse) => {
    // The guest bag token stays so the server can merge that bag into the account on the next
    // cart request; the cart provider drops it once the merge has happened.
    setAuth({ ...res.tokens, user: res.user });
    rememberLinkedOrders(res.linkedOrders);
  }, []);

  const api = useMemo<AuthApi>(
    () => ({
      user,
      ready,
      login: async (email, password) =>
        accept(
          await clientFetch<AuthResponse>('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          }),
        ),
      register: async (input) =>
        accept(
          await clientFetch<AuthResponse>('/auth/register', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
        ),
      logout: async () => {
        const auth = getAuth();
        setAuth(null);
        // A signed-out browser starts with an empty guest bag; the account bag stays on the server.
        setCartToken(null);
        if (auth) {
          await clientFetch('/auth/logout', {
            method: 'POST',
            body: JSON.stringify({ refreshToken: auth.refreshToken }),
          }).catch(() => undefined);
        }
      },
    }),
    [user, ready, accept],
  );

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}
