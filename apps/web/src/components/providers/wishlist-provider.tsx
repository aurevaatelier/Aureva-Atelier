'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useToast } from '@/components/ui/toast';

const STORAGE_KEY = 'aureva:wishlist';

interface WishlistApi {
  ids: ReadonlySet<string>;
  count: number;
  has: (productId: string) => boolean;
  toggle: (productId: string, productName?: string) => void;
}

const WishlistContext = createContext<WishlistApi | null>(null);

/**
 * Guest wishlist persisted in localStorage. Once customer accounts ship it will sync
 * to the Wishlist table via the API; the component surface stays the same.
 */
export function WishlistProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const toast = useToast();

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setIds(new Set(JSON.parse(raw) as string[]));
    } catch {
      /* storage unavailable (private mode) - wishlist stays in memory */
    }
  }, []);

  const toggle = useCallback(
    (productId: string, productName?: string) => {
      const next = new Set(ids);
      const adding = !next.has(productId);
      if (adding) next.add(productId);
      else next.delete(productId);
      setIds(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      toast.info(adding ? 'Saved to wishlist' : 'Removed from wishlist', productName);
    },
    [ids, toast],
  );

  const api = useMemo<WishlistApi>(
    () => ({ ids, count: ids.size, has: (id) => ids.has(id), toggle }),
    [ids, toggle],
  );

  return <WishlistContext.Provider value={api}>{children}</WishlistContext.Provider>;
}

export function useWishlist(): WishlistApi {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error('useWishlist must be used within <WishlistProvider>');
  return ctx;
}
