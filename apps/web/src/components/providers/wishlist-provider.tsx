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
import type { ProductSummary } from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { clientFetch, errorMessage } from '@/lib/client-api';

const STORAGE_KEY = 'aureva:wishlist';

export interface WishlistItem {
  product: ProductSummary;
  collection: { name: string; slug: string } | null;
  variant: { id: string; size: string | null; color: string | null; title: string | null } | null;
  variants: {
    id: string;
    size: string | null;
    color: string | null;
    title: string | null;
    priceOverride: number | null;
    sku: string | null;
    available: number | null;
    active: boolean;
  }[];
  createdAt?: string;
}
interface SavedEntry {
  productId: string;
  variantId?: string | null;
}
interface WishlistResponse {
  items: WishlistItem[];
}

interface WishlistApi {
  ids: ReadonlySet<string>;
  items: WishlistItem[];
  count: number;
  loading: boolean;
  syncing: boolean;
  syncFailed: boolean;
  has: (productId: string) => boolean;
  toggle: (
    productId: string,
    productName?: string,
    variantId?: string | null,
    product?: ProductSummary,
  ) => Promise<boolean>;
  remove: (productId: string) => Promise<boolean>;
  retrySync: () => Promise<void>;
  refresh: () => Promise<void>;
}

const WishlistContext = createContext<WishlistApi | null>(null);

function readGuest(): SavedEntry[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Map(
        parsed.flatMap((value): [string, SavedEntry][] => {
          if (typeof value === 'string') return [[value, { productId: value }]];
          if (
            value &&
            typeof value === 'object' &&
            'productId' in value &&
            typeof value.productId === 'string'
          ) {
            const entry = value as SavedEntry;
            return [
              [entry.productId, { productId: entry.productId, variantId: entry.variantId ?? null }],
            ];
          }
          return [];
        }),
      ).values(),
    ];
  } catch {
    return [];
  }
}

function writeGuest(entries: SavedEntry[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* memory fallback */
  }
}

export function WishlistProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const toast = useToast();
  const [entries, setEntries] = useState<SavedEntry[]>([]);
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [failedMerge, setFailedMerge] = useState<SavedEntry[] | null>(null);
  const userRef = useRef<string | null>(null);
  const session = useRef(0);
  const busy = useRef(new Set<string>());

  const fetchGuestItems = useCallback(async (saved: SavedEntry[]) => {
    const ids = saved.map((entry) => entry.productId);
    if (!ids.length) {
      setItems([]);
      return;
    }
    const response = await clientFetch<WishlistResponse>(
      `/wishlist/guest-products?ids=${encodeURIComponent(ids.join(','))}`,
    );
    setItems(
      response.items.map((item) => {
        const entry = saved.find((savedEntry) => savedEntry.productId === item.product.id);
        const selected = entry?.variantId
          ? item.variants.find((variant) => variant.id === entry.variantId)
          : null;
        return {
          ...item,
          variant: selected
            ? { id: selected.id, size: selected.size, color: selected.color, title: selected.title }
            : null,
        };
      }),
    );
  }, []);

  const refresh = useCallback(async () => {
    const generation = session.current;
    const owner = user?.id ?? null;
    if (!user) {
      await fetchGuestItems(readGuest());
      return;
    }
    const response = await clientFetch<WishlistResponse>('/wishlist');
    if (generation !== session.current || owner !== (userRef.current ?? null)) return;
    setItems(response.items);
    setEntries(
      response.items.map((item) => ({
        productId: item.product.id,
        variantId: item.variant?.id ?? null,
      })),
    );
  }, [fetchGuestItems, user]);

  const merge = useCallback(
    async (guest: SavedEntry[]) => {
      const generation = session.current;
      setSyncing(true);
      try {
        const response = await clientFetch<WishlistResponse>('/wishlist/merge', {
          method: 'POST',
          body: JSON.stringify({ items: guest }),
        });
        if (generation !== session.current) return;
        setItems(response.items);
        setEntries(
          response.items.map((item) => ({
            productId: item.product.id,
            variantId: item.variant?.id ?? null,
          })),
        );
        window.localStorage.removeItem(STORAGE_KEY);
        setFailedMerge(null);
      } catch (error) {
        if (generation !== session.current) throw error;
        setFailedMerge(guest);
        setEntries(guest);
        void fetchGuestItems(guest).catch(() => undefined);
        toast.error(
          'Wishlist sync paused',
          'Your saved pieces are still on this device. Please retry.',
        );
        throw error;
      } finally {
        setSyncing(false);
      }
    },
    [fetchGuestItems, toast],
  );

  useEffect(() => {
    if (!authReady) return;
    const nextUser = user?.id ?? null;
    session.current += 1;
    const changed = userRef.current !== nextUser;
    userRef.current = nextUser;
    let active = true;
    setLoading(true);
    if (changed) {
      setEntries([]);
      setItems([]);
    }
    void (async () => {
      try {
        if (nextUser) {
          const guest = readGuest();
          if (guest.length) await merge(guest);
          else await refresh();
        } else {
          const guest = readGuest();
          if (active) {
            setEntries(guest);
            await fetchGuestItems(guest);
          }
        }
      } catch {
        /* preserve existing state and local guest storage for retry */
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [authReady, user?.id, merge, refresh, fetchGuestItems]);

  const toggle = useCallback(
    async (
      productId: string,
      productName?: string,
      variantId?: string | null,
      product?: ProductSummary,
    ) => {
      if (busy.current.has(productId)) return false;
      busy.current.add(productId);
      const before = entries;
      const generation = session.current;
      const wasSaved = before.some((item) => item.productId === productId);
      const next = wasSaved
        ? before.filter((item) => item.productId !== productId)
        : [...before, { productId, variantId: variantId ?? null }];
      setEntries(next);
      if (user) {
        setItems((current) =>
          wasSaved
            ? current.filter((item) => item.product.id !== productId)
            : product
              ? [...current, { product, collection: null, variant: null, variants: [] }]
              : current,
        );
      } else {
        writeGuest(next);
        if (product && !wasSaved)
          setItems((current) => [
            ...current.filter((item) => item.product.id !== productId),
            { product, collection: null, variant: null, variants: [] },
          ]);
        if (wasSaved)
          setItems((current) => current.filter((item) => item.product.id !== productId));
      }
      try {
        if (user) {
          const response = wasSaved
            ? await clientFetch<WishlistResponse>(
                `/wishlist/items/${encodeURIComponent(productId)}`,
                { method: 'DELETE' },
              )
            : await clientFetch<WishlistResponse>('/wishlist/items', {
                method: 'POST',
                body: JSON.stringify({ productId, variantId: variantId ?? null }),
              });
          if (generation !== session.current) return false;
          setItems(response.items);
          setEntries(
            response.items.map((item) => ({
              productId: item.product.id,
              variantId: item.variant?.id ?? null,
            })),
          );
        } else await fetchGuestItems(next);
        toast.info(wasSaved ? 'Removed from wishlist' : 'Saved to wishlist', productName);
        return true;
      } catch (error) {
        if (generation !== session.current) return false;
        setEntries(before);
        if (user) void refresh().catch(() => undefined);
        else {
          writeGuest(before);
          void fetchGuestItems(before).catch(() => setItems([]));
        }
        toast.error('Could not update your wishlist', errorMessage(error));
        return false;
      } finally {
        busy.current.delete(productId);
      }
    },
    [entries, fetchGuestItems, refresh, toast, user],
  );

  const api = useMemo<WishlistApi>(
    () => ({
      ids: new Set(entries.map((entry) => entry.productId)),
      items,
      count: entries.length,
      loading,
      syncing,
      syncFailed: !!failedMerge,
      has: (id) => entries.some((entry) => entry.productId === id),
      toggle,
      remove: (productId) => toggle(productId),
      retrySync: async () => {
        if (user && failedMerge) await merge(failedMerge);
      },
      refresh: async () => {
        try {
          await refresh();
        } catch (error) {
          toast.error('Could not load your wishlist', errorMessage(error));
        }
      },
    }),
    [entries, items, loading, syncing, toggle, user, failedMerge, merge, refresh, toast],
  );

  return <WishlistContext.Provider value={api}>{children}</WishlistContext.Provider>;
}

export function useWishlist(): WishlistApi {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error('useWishlist must be used within <WishlistProvider>');
  return ctx;
}
