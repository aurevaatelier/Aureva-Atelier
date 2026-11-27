'use client';

import Image from 'next/image';
import type { CartView } from '@aureva/shared';
import { Totals } from '@/components/cart/parts';
import { formatPrice } from '@/lib/cn';

/** Read-only recap of the bag with server-calculated totals. */
export function OrderSummary({ cart }: { cart: CartView }) {
  return (
    <div>
      <ul className="divide-cocoa-100 divide-y">
        {cart.lines.map((l) => (
          <li key={l.id} className="flex gap-4 py-4 first:pt-0">
            <div className="bg-ivory-300 relative h-20 w-16 shrink-0 overflow-hidden">
              <Image src={l.imageUrl} alt="" fill sizes="64px" className="object-cover" />
              <span className="bg-cocoa-500 text-ivory-50 absolute -right-0 -top-0 flex size-5 items-center justify-center text-[10px]">
                {l.quantity}
              </span>
            </div>
            <div className="flex-1 text-sm">
              <p className="font-display text-cocoa-600 text-base leading-tight">{l.title}</p>
              <p className="text-cocoa-400 text-xs">
                {l.colorName} · Size {l.size}
              </p>
            </div>
            <p className="text-sm">{l.lineTotal === null ? '—' : formatPrice(l.lineTotal)}</p>
          </li>
        ))}
      </ul>
      <div className="border-cocoa-100 mt-4 border-t pt-5">
        <Totals cart={cart} />
      </div>
    </div>
  );
}
