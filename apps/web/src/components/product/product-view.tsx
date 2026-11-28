'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ProductDetail } from '@aureva/shared';
import { HeartIcon } from '@/components/icons';
import { useCart } from '@/components/providers/cart-provider';
import { useWishlist } from '@/components/providers/wishlist-provider';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  effectivePrice,
  isPurchasableStock,
  pickableSize,
  stockLabel,
  swatchBackground,
} from '@/lib/catalog';
import { Gallery } from './gallery';
import { PincodeChecker } from './pincode-checker';
import { Price } from './price';
import { RatingInline } from '@/components/reviews/stars';
import { SizeChart } from './size-chart';

const MAX_PER_ORDER = 10;

function Spec({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="border-cocoa-100/70 grid grid-cols-[8rem_1fr] gap-4 border-b py-3 text-sm last:border-0">
      <dt className="tracking-luxe text-cocoa-300 text-[11px] uppercase">{label}</dt>
      <dd className="text-cocoa-500">{value}</dd>
    </div>
  );
}

function Panel({
  title,
  children,
  open,
}: {
  title: string;
  children: React.ReactNode;
  open?: boolean;
}) {
  return (
    <details open={open} className="border-cocoa-100 group border-b">
      <summary className="font-display text-cocoa-600 flex cursor-pointer list-none items-center justify-between py-4 text-xl [&::-webkit-details-marker]:hidden">
        {title}
        <span
          aria-hidden
          className="text-champagne-500 text-2xl transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="text-cocoa-400 pb-5 text-sm leading-relaxed">{children}</div>
    </details>
  );
}

export function ProductView({
  product,
  initialColorSlug,
  initialSize,
}: {
  product: ProductDetail;
  initialColorSlug?: string;
  initialSize?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const cart = useCart();
  const wishlist = useWishlist();

  const [colorSlug, setColorSlug] = useState(
    product.colors.some((c) => c.slug === initialColorSlug)
      ? initialColorSlug!
      : (product.colors[0]?.slug ?? ''),
  );
  const color = product.colors.find((c) => c.slug === colorSlug) ?? product.colors[0];
  const [size, setSize] = useState<string | null>(() => {
    const c = product.colors.find((x) => x.slug === initialColorSlug) ?? product.colors[0];
    const s = c?.sizes.find((x) => x.size === initialSize);
    return s && pickableSize(s) ? s.size : null;
  });
  const [qty, setQty] = useState(1);

  // Keep the URL shareable: ?color=...&size=...
  useEffect(() => {
    const params = new URLSearchParams();
    if (color) params.set('color', color.slug);
    if (size) params.set('size', size);
    window.history.replaceState(null, '', `?${params}`);
  }, [color, size]);

  if (!color) return null;

  const selected = color.sizes.find((s) => s.size === size);
  const price = effectivePrice(product);
  const purchasable = !!selected && isPurchasableStock(selected.stock) && !!selected.variantId;
  const maxQty = purchasable ? Math.max(1, Math.min(selected.available ?? 1, MAX_PER_ORDER)) : 1;
  const canBuy = price !== null && purchasable;
  const wished = wishlist.has(product.id);

  let blocker: string | null = null;
  if (price === null)
    blocker = 'Pricing for this piece will be announced soon, so it cannot be ordered yet.';
  else if (!selected) blocker = 'Select a size to continue.';
  else if (selected.stock === 'OUT_OF_STOCK') blocker = 'This size is currently out of stock.';
  else if (selected.stock === 'UNSET') blocker = 'Availability for this size is being confirmed.';

  function chooseColor(slug: string) {
    const next = product.colors.find((c) => c.slug === slug);
    setColorSlug(slug);
    setQty(1);
    // Keep the chosen size only if the new colour is made in it and it is not sold out.
    const keep = next?.sizes.find((s) => s.size === size);
    if (!keep || !pickableSize(keep)) setSize(null);
  }

  /** The server prices the bag and re-checks stock; we only send which variant and how many. */
  async function addToBag(): Promise<boolean> {
    if (!canBuy || !selected?.variantId) return false;
    return cart.add(selected.variantId, qty);
  }

  return (
    <div className="mx-auto grid w-full max-w-[1440px] items-start gap-8 px-5 pb-14 pt-5 sm:px-8 lg:grid-cols-[52%_40%] lg:justify-between lg:gap-x-10 lg:px-12 lg:pb-20 lg:pt-8">
      <Gallery key={color.slug} images={color.images} />

      <div className="lg:sticky lg:top-40">
        <p className="eyebrow">Aureva Atelier</p>
        <h1 className="mt-2 text-4xl tracking-[0.08em] sm:text-5xl">{product.name}</h1>
        {/* Real published ratings only; jumps to the reviews below. */}
        <a
          href="#reviews"
          className="text-cocoa-400 hover:text-cocoa-700 mt-3 inline-flex min-h-8 items-center text-xs transition-colors"
          data-testid="product-rating-link"
        >
          {product.rating ? (
            <RatingInline rating={product.rating} size={14} />
          ) : (
            <span className="underline-offset-4 hover:underline">No reviews yet</span>
          )}
        </a>
        {product.collections[0] && (
          <p className="mt-3">
            <Link
              href={`/collections/${product.collections[0].slug}`}
              className="tracking-luxe text-cocoa-400 hover:text-champagne-600 inline-flex min-h-10 items-center text-[11px] uppercase underline underline-offset-4 transition-colors"
            >
              {product.collections[0].name}
            </Link>
          </p>
        )}
        {product.shortDescription && (
          <p className="text-cocoa-400 mt-3 max-w-md text-sm leading-relaxed">
            {product.shortDescription}
          </p>
        )}
        <Price
          regularPrice={product.regularPrice}
          salePrice={product.salePrice}
          className="mt-4 text-lg"
        />
        {price !== null && (
          <p className="text-cocoa-300 mt-1 text-xs">Shipping is calculated at checkout.</p>
        )}

        <fieldset className="mt-7">
          <legend className="tracking-luxe text-cocoa-400 mb-3 text-[11px] font-medium uppercase">
            Colour · <span className="text-cocoa-600">{color.name}</span>
          </legend>
          <div className="flex flex-wrap gap-3">
            {product.colors.map((c) => (
              <button
                key={c.slug}
                type="button"
                aria-label={`${c.name} — ${c.title}`}
                aria-pressed={c.slug === color.slug}
                title={c.name}
                onClick={() => chooseColor(c.slug)}
                className={cn(
                  'border-cocoa-100 size-9 rounded-full border transition-all duration-200',
                  c.slug === color.slug
                    ? 'ring-champagne-400 ring-offset-ivory scale-105 ring-1 ring-offset-2'
                    : 'hover:scale-105',
                )}
                style={{ background: swatchBackground(c) }}
              />
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-7">
          <legend className="mb-3 flex w-full items-center justify-between">
            <span className="tracking-luxe text-cocoa-400 text-[11px] font-medium uppercase">
              Size{color.sizeRange ? ` · ${color.sizeRange}` : ''}
            </span>
          </legend>
          <div className="flex flex-wrap gap-2.5">
            {color.sizes.map((s) => (
              <button
                key={s.size}
                type="button"
                disabled={!pickableSize(s)}
                aria-pressed={s.size === size}
                title={
                  !s.offered
                    ? 'Not available in this colour'
                    : s.stock === 'OUT_OF_STOCK'
                      ? 'Out of stock'
                      : undefined
                }
                onClick={() => {
                  setSize(s.size);
                  setQty(1);
                }}
                className={cn(
                  'h-11 min-w-12 border px-4 text-sm transition-colors',
                  s.size === size
                    ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                    : 'border-cocoa-100 text-cocoa-500 hover:border-champagne-400',
                  !pickableSize(s) &&
                    'text-cocoa-200 hover:border-cocoa-100 cursor-not-allowed line-through',
                )}
              >
                {s.size}
                {s.sizeNumber !== null && (
                  <span className="ml-1.5 text-[10px] opacity-60">{s.sizeNumber}</span>
                )}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between text-xs">
            <p className="text-cocoa-400" aria-live="polite">
              {stockLabel(selected)}
            </p>
            <SizeChart product={product} />
          </div>
        </fieldset>

        <div className="mt-7 flex items-center gap-5">
          <span className="tracking-luxe text-cocoa-400 text-[11px] font-medium uppercase">
            Quantity
          </span>
          <div className="border-cocoa-100 flex items-center border">
            <button
              type="button"
              aria-label="Decrease quantity"
              disabled={qty <= 1}
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="hover:bg-ivory-300 size-11 disabled:opacity-40"
            >
              −
            </button>
            <output aria-live="polite" className="w-10 text-center text-sm">
              {qty}
            </output>
            <button
              type="button"
              aria-label="Increase quantity"
              disabled={!purchasable || qty >= maxQty}
              onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
              className="hover:bg-ivory-300 size-11 disabled:opacity-40"
            >
              +
            </button>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap gap-3">
          <Button
            size="md"
            className="order-1 h-12 min-w-0 flex-1"
            disabled={!canBuy || cart.busy}
            onClick={async () => {
              if (await addToBag()) {
                toast.success('Added to bag', `${color.title} · ${selected?.size}`);
                cart.openBag();
              }
            }}
          >
            Add to bag
          </Button>
          <Button
            size="md"
            variant="secondary"
            className="order-3 h-12 w-full sm:order-2 sm:w-auto sm:min-w-0 sm:flex-1"
            disabled={!canBuy}
            onClick={async () => {
              if (await addToBag()) router.push('/checkout');
            }}
          >
            Buy now
          </Button>
          <button
            type="button"
            aria-pressed={wished}
            aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
            onClick={() => wishlist.toggle(product.id, product.name, selected?.variantId, product)}
            className={cn(
              'border-cocoa-100 hover:border-champagne-400 order-2 flex h-12 w-12 shrink-0 items-center justify-center border transition-colors sm:order-3',
              wished ? 'text-danger' : 'text-cocoa-500',
            )}
          >
            <HeartIcon filled={wished} />
          </button>
        </div>
        {blocker && (
          <p role="status" className="text-cocoa-400 mt-3 text-xs">
            {blocker}
          </p>
        )}

        <ul className="border-cocoa-100 mt-6 space-y-2 border-y py-4 text-xs leading-relaxed">
          <li className="text-cocoa-500">
            <span className="text-cocoa-600 font-medium">Delivery.</span> Complimentary shipping
            across India on orders above ₹2,999. Other charges and timelines are shown at checkout.
          </li>
          <li className="text-cocoa-500">
            <span className="text-cocoa-600 font-medium">Returns.</span> Covered by our{' '}
            <a href="/returns" className="text-cocoa-600 underline underline-offset-4">
              Returns &amp; Exchange policy
            </a>
            .
          </li>
        </ul>

        <PincodeChecker />

        <div className="border-cocoa-100 mt-6 border-t">
          <Panel title="Description" open>
            {product.description}
          </Panel>
          <Panel title="Fabric & care">
            <dl>
              <Spec label="Fabric" value={product.fabric ?? 'To be confirmed'} />
              <Spec label="Care" value={product.careInstructions} />
            </dl>
          </Panel>
          <Panel title="Embroidery & design">
            <dl>
              <Spec label="Work" value={product.embroidery} />
              <Spec label="Craft" value={product.craft} />
              <Spec label="Neckline" value={product.neckline} />
              <Spec label="Sleeves" value={product.sleeves} />
              <Spec label="Silhouette" value={product.silhouette} />
              {product.attributes.map((a) => (
                <Spec key={a.label} label={a.label} value={a.value} />
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
}
