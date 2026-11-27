'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { BagIcon } from '@/components/icons';
import { CouponBox, LineOptionsEditor, QuantityStepper, Totals } from '@/components/cart/parts';
import { useCart } from '@/components/providers/cart-provider';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatPrice } from '@/lib/cn';
import { productHref } from '@/lib/catalog';

export function CartPage() {
  const bag = useCart();
  const [editing, setEditing] = useState<string | null>(null);
  const cart = bag.cart;

  if (bag.loading && !cart) {
    return (
      <div className="container-luxe py-16" aria-busy="true" aria-label="Loading your bag">
        <Skeleton className="h-10 w-48" />
        <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_24rem]">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (!cart) {
    return (
      <div className="container-luxe py-24 text-center" role="alert">
        <p className="font-display text-cocoa-600 text-3xl">We couldn’t load your bag</p>
        <Button className="mt-8" onClick={() => void bag.refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className="container-luxe py-24 text-center">
        <BagIcon size={44} className="text-champagne-400 mx-auto" />
        <h1 className="mt-6 text-4xl">Your bag is empty</h1>
        <p className="text-cocoa-400 mt-3">Pieces you love will wait for you here.</p>
        <Link href="/shop" className="mt-8 inline-block">
          <Button size="lg">Continue shopping</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="container-luxe py-12 lg:py-16">
      <p className="eyebrow">Your bag</p>
      <h1 className="mt-2 text-5xl">
        Shopping bag <span className="text-cocoa-300 text-3xl">({cart.itemCount})</span>
      </h1>

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_24rem] lg:gap-16">
        <ul className="divide-cocoa-100 border-cocoa-100 divide-y border-y">
          {cart.lines.map((l) => (
            <li key={l.id} className="flex gap-4 py-6 sm:gap-6" data-line={l.sku}>
              <Link
                href={productHref(l.productSlug, l.colorSlug)}
                className="bg-ivory-300 relative block aspect-[3/4] w-24 shrink-0 overflow-hidden sm:w-32"
              >
                <Image src={l.imageUrl} alt={l.title} fill sizes="128px" className="object-cover" />
              </Link>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex justify-between gap-4">
                  <div>
                    <Link
                      href={productHref(l.productSlug, l.colorSlug)}
                      className="font-display text-cocoa-600 hover:text-champagne-600 text-xl leading-tight sm:text-2xl"
                    >
                      {l.title}
                    </Link>
                    <p className="text-cocoa-400 mt-1 text-sm">
                      {l.colorName} · Size {l.size}
                      {l.sizeNumber !== null && ` (${l.sizeNumber})`}
                    </p>
                    <p className="text-cocoa-300 text-xs">{l.sku}</p>
                  </div>
                  <p className="text-cocoa-600 shrink-0 text-right text-base">
                    {l.lineTotal === null ? '—' : formatPrice(l.lineTotal)}
                    {l.unitPrice !== null && l.quantity > 1 && (
                      <span className="text-cocoa-300 block text-xs">
                        {formatPrice(l.unitPrice)} each
                      </span>
                    )}
                  </p>
                </div>

                {l.issue && (
                  <p role="alert" className="text-danger mt-2 text-sm">
                    {l.issue.message}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-x-6 gap-y-3 pt-4">
                  <QuantityStepper
                    line={l}
                    disabled={bag.busy}
                    onChange={(q) => void bag.setQuantity(l.id, q)}
                  />
                  <button
                    type="button"
                    onClick={() => setEditing(editing === l.id ? null : l.id)}
                    aria-expanded={editing === l.id}
                    className="text-cocoa-500 hover:text-champagne-600 text-xs underline underline-offset-4"
                  >
                    Change colour / size
                  </button>
                  <button
                    type="button"
                    onClick={() => void bag.remove(l.id)}
                    className="text-cocoa-300 hover:text-danger text-xs underline underline-offset-4"
                  >
                    Remove
                  </button>
                </div>
                {editing === l.id && <LineOptionsEditor line={l} onDone={() => setEditing(null)} />}
              </div>
            </li>
          ))}
        </ul>

        <aside className="bg-ivory-100 border-cocoa-100 h-fit space-y-8 border p-6 sm:p-8 lg:sticky lg:top-40">
          <h2 className="text-3xl">Order summary</h2>
          <CouponBox />
          <Totals cart={cart} />
          {cart.blockers.length > 0 && (
            <ul role="alert" className="text-danger space-y-1 text-xs">
              {cart.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
          <Link
            href="/checkout"
            aria-disabled={!cart.canCheckout}
            className={cart.canCheckout ? 'block' : 'pointer-events-none block'}
          >
            <Button size="lg" className="w-full" disabled={!cart.canCheckout}>
              Proceed to checkout
            </Button>
          </Link>
          <Link
            href="/shop"
            className="text-cocoa-400 hover:text-cocoa-700 block text-center text-sm underline underline-offset-4"
          >
            Continue shopping
          </Link>
        </aside>
      </div>
    </div>
  );
}
