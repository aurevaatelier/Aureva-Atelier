'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { HeartIcon } from '@/components/icons';
import { useCart } from '@/components/providers/cart-provider';
import { useWishlist } from '@/components/providers/wishlist-provider';
import type { WishlistItem } from '@/components/providers/wishlist-provider';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { formatPrice } from '@/lib/cn';
import { productHref } from '@/lib/catalog';

function Skeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-9 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="animate-pulse">
          <div className="bg-ivory-300 aspect-[3/4]" />
          <div className="bg-ivory-300 mx-auto mt-4 h-4 w-3/4" />
          <div className="bg-ivory-300 mx-auto mt-3 h-3 w-1/3" />
        </div>
      ))}
    </div>
  );
}

export function WishlistPage() {
  const wishlist = useWishlist();
  const cart = useCart();
  const toast = useToast();
  const refreshOnMount = useRef(wishlist.refresh);
  const [selection, setSelection] = useState<WishlistItem | null>(null);
  const [color, setColor] = useState('');
  const [size, setSize] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    void refreshOnMount.current();
  }, []);

  const colors = useMemo(
    () => [
      ...new Set((selection?.variants ?? []).map((v) => v.color).filter((x): x is string => !!x)),
    ],
    [selection],
  );
  const sizes = useMemo(
    () => [
      ...new Set(
        (selection?.variants ?? [])
          .filter((v) => !color || v.color === color)
          .map((v) => v.size)
          .filter((x): x is string => !!x),
      ),
    ],
    [selection, color],
  );
  const chosen = selection?.variants.find(
    (v) => v.color === (color || null) && v.size === (size || null),
  );
  const available =
    !!chosen?.active && !!chosen.sku && chosen.available !== null && chosen.available > 0;
  const price =
    selection && chosen
      ? (chosen.priceOverride ?? selection.product.salePrice ?? selection.product.regularPrice)
      : selection
        ? (selection.product.salePrice ?? selection.product.regularPrice)
        : null;

  function openSelection(item: WishlistItem) {
    setSelection(item);
    const savedVariant = item.variants.find((v) => v.id === item.variant?.id);
    setColor(savedVariant?.color ?? item.variants.find((v) => v.color)?.color ?? '');
    setSize(savedVariant?.size ?? '');
  }

  async function addToBag() {
    if (!selection || !chosen?.id || !available || adding) return;
    setAdding(true);
    const ok = await cart.add(chosen.id, 1);
    setAdding(false);
    if (ok) {
      toast.success(
        'Added to bag',
        `${selection.product.name}${chosen.size ? ` · ${chosen.size}` : ''}`,
      );
      setSelection(null);
      cart.openBag();
    }
  }

  if (wishlist.loading)
    return (
      <main className="container-luxe py-12 sm:py-16">
        <p className="eyebrow">Aureva Atelier</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">Your Wishlist</h1>
        <div className="mt-9">
          <Skeleton />
        </div>
      </main>
    );

  return (
    <main className="container-luxe min-h-[55vh] py-12 sm:py-16">
      <header className="mb-9 text-center sm:mb-12">
        <p className="eyebrow">Aureva Atelier</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">Your Wishlist</h1>
        <p className="text-cocoa-400 mt-3 text-sm">A little collection of everything you love.</p>
        {wishlist.count > 0 && (
          <p className="tracking-luxe text-cocoa-300 mt-4 text-[10px] uppercase">
            {wishlist.count} {wishlist.count === 1 ? 'piece' : 'pieces'}
          </p>
        )}
      </header>

      {wishlist.syncing && (
        <div className="text-cocoa-400 mb-5 text-center text-xs" role="status">
          Syncing saved pieces…
        </div>
      )}
      {wishlist.count === 0 ? (
        <section className="mx-auto flex max-w-lg flex-col items-center py-12 text-center">
          <HeartIcon size={34} />
          <h2 className="font-display mt-6 text-3xl">Your wishlist is waiting.</h2>
          <p className="text-cocoa-400 mt-3 max-w-sm text-sm leading-relaxed">
            Save the pieces you love and come back to them whenever you like.
          </p>
          <Link
            href="/shop"
            className="bg-cocoa-500 text-ivory-50 hover:bg-cocoa-600 mt-7 inline-flex min-h-12 items-center justify-center px-8 text-xs uppercase tracking-[0.16em] transition-colors"
          >
            Explore Collection
          </Link>
        </section>
      ) : (
        <>
          {wishlist.items.length === 0 ? (
            <Skeleton />
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-9 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
              {wishlist.items.map((item) => (
                <article key={item.product.id} className="group min-w-0">
                  <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
                    <Link
                      href={productHref(item.product.slug, item.product.colors[0]?.slug)}
                      aria-label={item.product.name}
                      className="absolute inset-0"
                    >
                      {item.product.colors[0] && (
                        <Image
                          src={item.product.colors[0].imageUrl}
                          alt={item.product.colors[0].images[0]?.alt ?? item.product.name}
                          fill
                          sizes="(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw"
                          className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      )}
                    </Link>
                    {item.variants.length > 0 && item.variants.every((v) => v.available === 0) && (
                      <span className="bg-ivory-50/95 text-cocoa-500 absolute left-2 top-2 px-2 py-1 text-[9px] uppercase tracking-wider sm:left-3 sm:top-3 sm:px-3">
                        Out of stock
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${item.product.name} from wishlist`}
                      onClick={() => void wishlist.remove(item.product.id)}
                      className="bg-ivory-50/95 text-danger absolute right-2 top-2 flex size-9 items-center justify-center rounded-full transition-colors hover:bg-white sm:right-3 sm:top-3"
                    >
                      <HeartIcon size={17} filled />
                    </button>
                  </div>
                  <div className="pt-3 text-center sm:pt-4">
                    {item.collection && <p className="eyebrow">{item.collection.name}</p>}
                    <h2 className="font-display mt-1 text-base leading-snug sm:text-lg">
                      <Link
                        href={productHref(item.product.slug, item.product.colors[0]?.slug)}
                        className="hover:text-champagne-600"
                      >
                        {item.product.name}
                      </Link>
                    </h2>
                    {item.variant?.color && (
                      <p className="text-cocoa-300 mt-1 text-xs">
                        {item.variant.color}
                        {item.variant.size ? ` · ${item.variant.size}` : ''}
                      </p>
                    )}
                    <p className="text-cocoa-500 mt-2 text-sm">
                      {item.product.salePrice !== null &&
                      item.product.salePrice < (item.product.regularPrice ?? Infinity) ? (
                        <>
                          <span>{formatPrice(item.product.salePrice)}</span>
                          <span className="text-cocoa-200 ml-2 line-through">
                            {formatPrice(item.product.regularPrice!)}
                          </span>
                        </>
                      ) : item.product.regularPrice === null ? (
                        'Price to be announced'
                      ) : (
                        formatPrice(item.product.regularPrice)
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => openSelection(item)}
                      disabled={
                        !item.variants.some(
                          (v) => v.active && v.sku && v.available !== null && v.available > 0,
                        )
                      }
                      className="border-cocoa-200 text-cocoa-600 hover:border-cocoa-500 mt-3 min-h-10 w-full border px-2 text-[10px] uppercase tracking-wider transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:mt-4 sm:min-h-11 sm:text-[11px]"
                    >
                      {item.variants.length && item.variants.every((v) => v.available === 0)
                        ? 'Out of Stock'
                        : 'Add to Bag'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {wishlist.syncFailed && (
            <button
              type="button"
              className="text-champagne-600 mx-auto mt-8 block text-xs underline"
              onClick={() => void wishlist.retrySync()}
            >
              Retry wishlist sync
            </button>
          )}
        </>
      )}

      {selection && (
        <div
          className="bg-cocoa-800/40 fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-5"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelection(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="wishlist-select-title"
            className="bg-ivory-50 w-full max-w-md p-6 sm:p-8"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Add to Bag</p>
                <h2 id="wishlist-select-title" className="font-display mt-1 text-2xl">
                  {selection.product.name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close variant selection"
                onClick={() => setSelection(null)}
                className="text-cocoa-400 p-2"
              >
                ×
              </button>
            </div>
            <p className="text-cocoa-500 mt-3 text-sm" aria-live="polite">
              {price === null ? 'Price to be announced' : formatPrice(price)}
            </p>
            {colors.length > 0 && (
              <fieldset className="mt-6">
                <legend className="tracking-luxe text-cocoa-400 mb-2 text-[10px] uppercase">
                  Colour
                </legend>
                <div className="flex flex-wrap gap-2">
                  {colors.map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={value === color}
                      onClick={() => {
                        setColor(value);
                        setSize('');
                      }}
                      className={`min-h-10 border px-3 text-xs ${value === color ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50' : 'border-cocoa-100 text-cocoa-500'}`}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            {sizes.length > 0 && (
              <fieldset className="mt-5">
                <legend className="tracking-luxe text-cocoa-400 mb-2 text-[10px] uppercase">
                  Size
                </legend>
                <div className="flex flex-wrap gap-2">
                  {sizes.map((value) => {
                    const option = selection.variants.find(
                      (v) => v.color === (color || null) && v.size === value,
                    );
                    const enabled =
                      !!option?.active &&
                      !!option.sku &&
                      option.available !== null &&
                      option.available > 0;
                    return (
                      <button
                        key={value}
                        type="button"
                        disabled={!enabled}
                        aria-pressed={value === size}
                        title={!enabled ? 'Unavailable' : undefined}
                        onClick={() => setSize(value)}
                        className={`min-h-10 min-w-12 border px-3 text-xs disabled:cursor-not-allowed disabled:opacity-35 ${value === size ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50' : 'border-cocoa-100 text-cocoa-500'}`}
                      >
                        {value}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {chosen && !available && (
              <p role="status" className="text-danger mt-3 text-xs">
                This selection is currently unavailable.
              </p>
            )}
            <Button
              className="mt-6 w-full"
              disabled={!available || price === null || adding}
              onClick={() => void addToBag()}
            >
              {adding ? 'Adding…' : 'Add to Bag'}
            </Button>
          </section>
        </div>
      )}
    </main>
  );
}
