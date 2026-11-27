'use client';

import Image from 'next/image';
import Link from 'next/link';
import { BagIcon } from '@/components/icons';
import { QuantityStepper } from '@/components/cart/parts';
import { useCart } from '@/components/providers/cart-provider';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { formatPrice } from '@/lib/cn';
import { productHref } from '@/lib/catalog';

export function CartDrawer() {
  const bag = useCart();
  const cart = bag.cart;
  const lines = cart?.lines ?? [];

  return (
    <Drawer
      open={bag.bagOpen}
      onClose={bag.closeBag}
      title={`Your Bag${bag.count ? ` (${bag.count})` : ''}`}
      footer={
        cart && lines.length > 0 ? (
          <div>
            <div className="flex items-baseline justify-between">
              <span className="tracking-luxe text-cocoa-500 text-[11px] uppercase">Subtotal</span>
              <span className="font-display text-cocoa-600 text-2xl">
                {formatPrice(cart.subtotal - cart.discount)}
              </span>
            </div>
            <p className="text-cocoa-300 mt-3 text-xs">
              Shipping and coupons are applied in your bag.
            </p>
            <div className="mt-4 grid gap-2">
              <Link href="/cart" onClick={bag.closeBag}>
                <Button variant="secondary" className="w-full">
                  View bag
                </Button>
              </Link>
              <Link href="/checkout" onClick={bag.closeBag}>
                <Button className="w-full" disabled={!cart.canCheckout}>
                  Checkout
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <Button className="w-full" onClick={bag.closeBag}>
            Continue shopping
          </Button>
        )
      }
    >
      {lines.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center text-center">
          <BagIcon size={36} className="text-champagne-400" />
          <p className="font-display text-cocoa-600 mt-5 text-2xl">Your bag is empty</p>
          <p className="text-cocoa-400 mt-2 max-w-xs text-sm">
            Pieces you love will wait for you here.
          </p>
        </div>
      ) : (
        <ul className="divide-cocoa-100 divide-y">
          {lines.map((l) => (
            <li key={l.id} className="flex gap-4 py-5 first:pt-0">
              <Link
                href={productHref(l.productSlug, l.colorSlug)}
                onClick={bag.closeBag}
                className="bg-ivory-300 relative block h-28 w-20 shrink-0 overflow-hidden"
              >
                <Image src={l.imageUrl} alt={l.title} fill sizes="80px" className="object-cover" />
              </Link>
              <div className="flex flex-1 flex-col">
                <p className="font-display text-cocoa-600 text-lg leading-tight">{l.title}</p>
                <p className="text-cocoa-400 mt-1 text-xs">
                  {l.colorName} · Size {l.size}
                </p>
                <p className="text-cocoa-500 mt-1 text-sm">
                  {l.unitPrice === null ? 'Price to be announced' : formatPrice(l.unitPrice)}
                </p>
                {l.issue && (
                  <p role="alert" className="text-danger mt-1 text-xs">
                    {l.issue.message}
                  </p>
                )}
                <div className="mt-auto flex items-center justify-between pt-3">
                  <QuantityStepper
                    line={l}
                    size="sm"
                    disabled={bag.busy}
                    onChange={(q) => void bag.setQuantity(l.id, q)}
                  />
                  <button
                    type="button"
                    onClick={() => void bag.remove(l.id)}
                    className="text-cocoa-300 hover:text-danger text-xs underline underline-offset-4"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
