'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { CartLineView, CartView } from '@aureva/shared';
import { useCart } from '@/components/providers/cart-provider';
import { Button } from '@/components/ui/button';
import { cn, formatPrice } from '@/lib/cn';
import { pickableSize, swatchBackground } from '@/lib/catalog';

export function QuantityStepper({
  line,
  disabled,
  onChange,
  size = 'md',
}: {
  line: CartLineView;
  disabled?: boolean;
  onChange: (q: number) => void;
  size?: 'sm' | 'md';
}) {
  const btn = cn('hover:bg-ivory-300 disabled:opacity-40', size === 'sm' ? 'size-8' : 'size-10');
  return (
    <div className="border-cocoa-100 flex items-center border">
      <button
        type="button"
        aria-label={`Decrease quantity of ${line.title}`}
        disabled={disabled || line.quantity <= 1}
        onClick={() => onChange(line.quantity - 1)}
        className={btn}
      >
        −
      </button>
      <output aria-live="polite" className="w-8 text-center text-sm">
        {line.quantity}
      </output>
      <button
        type="button"
        aria-label={`Increase quantity of ${line.title}`}
        disabled={disabled || line.quantity >= line.maxQuantity}
        onClick={() => onChange(line.quantity + 1)}
        className={btn}
      >
        +
      </button>
    </div>
  );
}

/** Change colour and/or size of a line, limited to valid, in-stock options of the same product. */
export function LineOptionsEditor({ line, onDone }: { line: CartLineView; onDone: () => void }) {
  const cart = useCart();
  const [colorSlug, setColorSlug] = useState(line.colorSlug);
  const color = line.options.find((c) => c.slug === colorSlug) ?? line.options[0];

  return (
    <div
      className="bg-ivory-100 border-cocoa-100 mt-4 border p-4"
      role="group"
      aria-label="Change options"
    >
      <p className="tracking-luxe text-cocoa-400 text-[10px] uppercase">
        Colour · <span className="text-cocoa-600">{color?.name}</span>
      </p>
      <div className="mt-2 flex gap-2">
        {line.options.map((c) => (
          <button
            key={c.slug}
            type="button"
            aria-label={c.name}
            aria-pressed={c.slug === colorSlug}
            onClick={() => setColorSlug(c.slug)}
            className={cn(
              'border-cocoa-100 size-7 rounded-full border',
              c.slug === colorSlug &&
                'ring-champagne-400 ring-offset-ivory-100 ring-1 ring-offset-2',
            )}
            style={{ background: swatchBackground(c) }}
          />
        ))}
      </div>
      <p className="tracking-luxe text-cocoa-400 mt-4 text-[10px] uppercase">Size</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {color?.sizes.map((s) => {
          const current = color.slug === line.colorSlug && s.size === line.size;
          return (
            <button
              key={s.size}
              type="button"
              disabled={!pickableSize(s) || cart.busy}
              aria-pressed={current}
              title={!s.offered ? 'Not available in this colour' : undefined}
              onClick={async () => {
                if (current || !s.variantId) return onDone();
                if (await cart.changeVariant(line.id, s.variantId)) onDone();
              }}
              className={cn(
                'h-9 min-w-11 border px-3 text-xs',
                current
                  ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                  : 'border-cocoa-100 hover:border-champagne-400',
                !pickableSize(s) && 'text-cocoa-200 cursor-not-allowed line-through',
              )}
            >
              {s.size}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onDone}
        className="text-cocoa-400 mt-3 text-xs underline underline-offset-4"
      >
        Cancel
      </button>
    </div>
  );
}

export function CouponBox() {
  const cart = useCart();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const applied = cart.cart?.coupon;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setError(undefined);
    const res = await cart.applyCoupon(code.trim());
    if (res.ok) setCode('');
    else setError(res.message);
  }

  if (applied) {
    return (
      <div>
        <div className="bg-champagne-50 border-champagne-300 flex items-center justify-between border px-4 py-3 text-sm">
          <span>
            <span className="text-cocoa-600 font-medium">{applied.code}</span> applied
          </span>
          <button
            type="button"
            onClick={() => void cart.removeCoupon()}
            className="text-cocoa-400 hover:text-danger text-xs underline underline-offset-4"
          >
            Remove
          </button>
        </div>
        {cart.cart?.couponMessage && (
          <p role="alert" className="text-danger mt-2 text-xs">
            {cart.cart.couponMessage}
          </p>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate>
      <label
        htmlFor="coupon"
        className="tracking-luxe text-cocoa-400 mb-2 block text-[11px] uppercase"
      >
        Coupon code
      </label>
      <div className="flex gap-2">
        <input
          id="coupon"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          autoComplete="off"
          placeholder="Enter code"
          aria-invalid={!!error}
          aria-describedby={error ? 'coupon-error' : undefined}
          className="border-cocoa-100 bg-ivory-50 focus:border-champagne-400 h-11 w-full border px-3 text-sm uppercase focus:outline-none"
        />
        <Button type="submit" variant="secondary" size="sm" className="h-11" loading={cart.busy}>
          Apply
        </Button>
      </div>
      {error && (
        <p id="coupon-error" role="alert" className="text-danger mt-2 text-xs">
          {error}
        </p>
      )}
    </form>
  );
}

export function Totals({ cart, showShipping = true }: { cart: CartView; showShipping?: boolean }) {
  const payable = cart.subtotal - cart.discount;
  const shortfall =
    cart.freeShippingThreshold !== null && cart.shipping !== 0 && cart.lines.length > 0
      ? cart.freeShippingThreshold - payable
      : 0;
  const row = 'flex items-baseline justify-between text-sm';
  return (
    <div>
      <dl className="space-y-3">
        <div className={row}>
          <dt className="text-cocoa-400">Subtotal</dt>
          <dd>{formatPrice(cart.subtotal)}</dd>
        </div>
        {cart.discount > 0 && (
          <div className={row}>
            <dt className="text-cocoa-400">Discount ({cart.coupon?.code})</dt>
            <dd className="text-success">− {formatPrice(cart.discount)}</dd>
          </div>
        )}
        {showShipping && (
          <div className={row}>
            <dt className="text-cocoa-400">Shipping</dt>
            <dd>
              {cart.shipping === null
                ? 'Not available yet'
                : cart.shipping === 0
                  ? 'Free'
                  : formatPrice(cart.shipping)}
            </dd>
          </div>
        )}
        <div className="border-cocoa-100 flex items-baseline justify-between border-t pt-4">
          <dt className="tracking-luxe text-cocoa-500 text-[11px] uppercase">Total</dt>
          <dd className="font-display text-cocoa-600 text-3xl" data-testid="cart-total">
            {formatPrice(cart.total)}
          </dd>
        </div>
      </dl>
      {showShipping && shortfall > 0 && (
        <p className="text-cocoa-400 mt-4 text-xs">
          Add <span className="text-cocoa-600 font-medium">{formatPrice(shortfall)}</span> more for
          free shipping.
        </p>
      )}
    </div>
  );
}
