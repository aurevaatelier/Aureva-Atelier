'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { CartView } from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { clientFetch, errorMessage, getCartToken, setCartToken } from '@/lib/client-api';

interface CartApi {
  /** Server-priced bag. null until the first load. */
  cart: CartView | null;
  /** Items in the bag (for the header badge). */
  count: number;
  loading: boolean;
  /** true while a change is in flight (disable controls to avoid racing edits) */
  busy: boolean;
  add: (variantId: string, quantity: number) => Promise<boolean>;
  setQuantity: (itemId: string, quantity: number) => Promise<boolean>;
  changeVariant: (itemId: string, variantId: string, quantity?: number) => Promise<boolean>;
  remove: (itemId: string) => Promise<boolean>;
  applyCoupon: (code: string) => Promise<{ ok: boolean; message?: string }>;
  removeCoupon: () => Promise<void>;
  /** Re-read the bag from the server, optionally pricing shipping for a delivery method. */
  refresh: (method?: string) => Promise<CartView | null>;
  shippingMethod: string | undefined;
  setShippingMethod: (code: string | undefined) => void;
  bagOpen: boolean;
  openBag: () => void;
  closeBag: () => void;
}

const CartContext = createContext<CartApi | null>(null);

/**
 * The bag lives on the server (guest: identified by a token; customer: attached to the account).
 * The browser never computes prices or totals - it only displays what the API returns.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const toast = useToast();
  const [cart, setCart] = useState<CartView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bagOpen, setBagOpen] = useState(false);
  const [shippingMethod, setShippingMethod] = useState<string | undefined>();
  const methodRef = useRef<string | undefined>(undefined);
  methodRef.current = shippingMethod;

  const q = (m = methodRef.current) => (m ? `?method=${encodeURIComponent(m)}` : '');

  const accept = useCallback((view: CartView) => {
    // Guests keep the token the API hands out; once signed in the bag belongs to the account.
    setCartToken(view.cartToken);
    setCart(view);
    return view;
  }, []);

  const refresh = useCallback(
    async (method?: string) => {
      try {
        const view = accept(await clientFetch<CartView>(`/cart${q(method ?? methodRef.current)}`));
        return view;
      } catch {
        return null;
      } finally {
        setLoading(false);
      }
    },
    [accept],
  );

  // Load on start, and again whenever the customer signs in or out (this is where a guest bag is
  // merged into the account, and where a signed-in customer's saved bag comes back).
  useEffect(() => {
    if (!ready) return;
    setLoading(true);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user?.id]);

  /** Runs a mutation; on failure shows the server's reason and re-syncs the bag. */
  const mutate = useCallback(
    async (fn: () => Promise<CartView>): Promise<boolean> => {
      setBusy(true);
      try {
        accept(await fn());
        return true;
      } catch (err) {
        toast.error('Could not update your bag', errorMessage(err));
        void refresh();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [accept, refresh, toast],
  );

  const send = (path: string, method: string, body?: unknown) =>
    clientFetch<CartView>(`${path}${q()}`, {
      method,
      body: body ? JSON.stringify(body) : undefined,
    });

  const api = useMemo<CartApi>(
    () => ({
      cart,
      count: cart?.itemCount ?? 0,
      loading,
      busy,
      add: (variantId, quantity) =>
        mutate(() => send('/cart/items', 'POST', { variantId, quantity })),
      setQuantity: (itemId, quantity) =>
        mutate(() => send(`/cart/items/${itemId}`, 'PATCH', { quantity })),
      changeVariant: (itemId, variantId, quantity) =>
        mutate(() => send(`/cart/items/${itemId}`, 'PATCH', { variantId, quantity })),
      remove: (itemId) => mutate(() => send(`/cart/items/${itemId}`, 'DELETE')),
      applyCoupon: async (code) => {
        setBusy(true);
        try {
          accept(await send('/cart/coupon', 'POST', { code }));
          return { ok: true };
        } catch (err) {
          return { ok: false, message: errorMessage(err) };
        } finally {
          setBusy(false);
        }
      },
      removeCoupon: async () => {
        await mutate(() => send('/cart/coupon', 'DELETE'));
      },
      refresh,
      shippingMethod,
      setShippingMethod,
      bagOpen,
      openBag: () => setBagOpen(true),
      closeBag: () => setBagOpen(false),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cart, loading, busy, mutate, refresh, shippingMethod, bagOpen, accept],
  );

  return <CartContext.Provider value={api}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within <CartProvider>');
  return ctx;
}

export { getCartToken };
