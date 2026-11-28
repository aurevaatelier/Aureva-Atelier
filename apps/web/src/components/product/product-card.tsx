'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import type { ProductSummary } from '@aureva/shared';
import { EyeIcon, HeartIcon } from '@/components/icons';
import { useWishlist } from '@/components/providers/wishlist-provider';
import { cn } from '@/lib/cn';
import {
  AVAILABILITY_LABEL,
  availabilityOf,
  pickableSize,
  productHref,
  swatchBackground,
} from '@/lib/catalog';

const AVAILABILITY_DOT = {
  IN_STOCK: 'bg-success',
  LOW_STOCK: 'bg-champagne-500',
  SOLD_OUT: 'bg-danger',
  UNCONFIRMED: 'bg-cocoa-200',
} as const;
import { Price } from './price';
import { RatingInline } from '@/components/reviews/stars';
import { QuickView } from './quick-view';

interface ProductCardProps {
  product: ProductSummary;
  /**
   * When set, the card represents one colourway (its own name, image, sizes and link) instead of
   * the whole product with a swatch switcher. Used by listing grids.
   */
  colorSlug?: string;
  priority?: boolean;
}

export function ProductCard({ product, colorSlug, priority = false }: ProductCardProps) {
  const fixedIdx = colorSlug ? product.colors.findIndex((c) => c.slug === colorSlug) : -1;
  const [pickedIdx, setPickedIdx] = useState(0);
  const [quickView, setQuickView] = useState(false);
  const wishlist = useWishlist();

  const colorIdx = fixedIdx >= 0 ? fixedIdx : pickedIdx;
  const color = product.colors[colorIdx] ?? product.colors[0];
  const wished = wishlist.has(product.id);
  const href = productHref(product.slug, color?.slug);
  const title = fixedIdx >= 0 && color ? color.title : product.name;
  const availability = color ? availabilityOf(color) : 'UNCONFIRMED';
  const sizes = '(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw';

  return (
    <article className="group relative">
      <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
        <Link href={href} aria-label={title} className="absolute inset-0 z-0">
          {color && (
            <>
              <Image
                src={color.imageUrl}
                alt={color.images[0]?.alt ?? title}
                fill
                sizes={sizes}
                priority={priority}
                className={cn(
                  'object-cover transition-all duration-700 ease-out',
                  color.hoverImageUrl ? 'group-hover:opacity-0' : 'group-hover:scale-105',
                )}
              />
              {color.hoverImageUrl && (
                <Image
                  src={color.hoverImageUrl}
                  alt=""
                  fill
                  sizes={sizes}
                  className="scale-105 object-cover opacity-0 transition-all duration-700 ease-out group-hover:scale-100 group-hover:opacity-100"
                />
              )}
            </>
          )}
        </Link>

        {product.isNew && (
          <span className="bg-ivory-50/95 tracking-luxe text-cocoa-500 pointer-events-none absolute left-3 top-3 px-3 py-1 text-[10px] font-medium uppercase">
            New
          </span>
        )}

        <button
          type="button"
          aria-label={
            wished ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`
          }
          aria-pressed={wished}
          onClick={() => wishlist.toggle(product.id, product.name, undefined, product)}
          className={cn(
            'bg-ivory-50/90 absolute right-3 top-3 z-10 flex size-9 items-center justify-center rounded-full transition-all duration-300 hover:scale-110',
            wished ? 'text-danger' : 'text-cocoa-500 hover:text-danger',
          )}
        >
          <HeartIcon size={18} filled={wished} />
        </button>

        <button
          type="button"
          onClick={() => setQuickView(true)}
          className="bg-ivory-50/95 tracking-luxe text-cocoa-600 hover:bg-cocoa-500 hover:text-ivory-50 absolute inset-x-3 bottom-3 z-10 flex h-10 items-center justify-center gap-2 text-[10px] font-medium uppercase transition-all duration-300 lg:translate-y-[calc(100%+12px)] lg:group-focus-within:translate-y-0 lg:group-hover:translate-y-0"
        >
          <EyeIcon size={15} /> Quick view
        </button>
      </div>

      <div className="pt-4 text-center">
        {product.craft && <p className="eyebrow">{product.craft}</p>}
        <h3 className="mt-1.5 text-lg leading-snug">
          <Link href={href} className="hover:text-champagne-600 transition-colors">
            {title}
          </Link>
        </h3>
        {fixedIdx >= 0 && color && <p className="text-cocoa-300 mt-0.5 text-xs">{color.name}</p>}
        <Price
          regularPrice={product.regularPrice}
          salePrice={product.salePrice}
          className="mt-1.5"
        />
        {/* Fixed-height line so every card in a row stays the same size; empty without reviews. */}
        <div className="mt-1 flex h-4 items-center justify-center" data-testid="card-rating">
          {product.rating && <RatingInline rating={product.rating} size={11} />}
        </div>

        {/* Colourway cards: every colour the design comes in, each linking to its own page. */}
        {fixedIdx >= 0 && product.colors.length > 1 && (
          <ul aria-label="Available colours" className="mt-3 flex justify-center gap-3">
            {product.colors.map((c, i) => (
              <li key={c.slug}>
                <Link
                  href={productHref(product.slug, c.slug)}
                  aria-label={c.name}
                  aria-current={i === colorIdx}
                  title={c.name}
                  className={cn(
                    'border-cocoa-100 relative block size-4 rounded-full border transition-all duration-200 before:absolute before:-inset-1.5 before:content-[""]',
                    i === colorIdx
                      ? 'ring-champagne-400 ring-offset-ivory ring-1 ring-offset-2'
                      : 'hover:scale-110',
                  )}
                  style={{ background: swatchBackground(c) }}
                />
              </li>
            ))}
          </ul>
        )}

        {fixedIdx < 0 && product.colors.length > 1 && (
          <div role="group" aria-label="Colour" className="mt-3 flex justify-center gap-3">
            {product.colors.map((c, i) => (
              <button
                key={c.slug}
                type="button"
                aria-label={c.name}
                aria-pressed={i === colorIdx}
                title={c.name}
                onClick={() => setPickedIdx(i)}
                className={cn(
                  'border-cocoa-100 relative size-4 rounded-full border transition-all duration-200 before:absolute before:-inset-1.5 before:content-[""]',
                  i === colorIdx
                    ? 'ring-champagne-400 ring-offset-ivory scale-110 ring-1 ring-offset-2'
                    : 'hover:scale-110',
                )}
                style={{ background: swatchBackground(c) }}
              />
            ))}
          </div>
        )}

        {color && (
          <ul aria-label="Sizes" className="mt-3 flex justify-center gap-2.5 text-[11px]">
            {color.sizes.map((s) => (
              <li
                key={s.size}
                className={cn(
                  'tracking-wider',
                  pickableSize(s) ? 'text-cocoa-500' : 'text-cocoa-200 line-through',
                )}
                title={
                  !s.offered
                    ? 'Not available in this colour'
                    : s.stock === 'OUT_OF_STOCK'
                      ? 'Sold out'
                      : undefined
                }
              >
                {s.size}
              </li>
            ))}
          </ul>
        )}

        {color && (
          <p
            data-availability={availability}
            className="text-cocoa-400 mt-3 flex items-center justify-center gap-1.5 text-[11px]"
          >
            <span
              aria-hidden
              className={cn('size-1.5 rounded-full', AVAILABILITY_DOT[availability])}
            />
            {AVAILABILITY_LABEL[availability]}
          </p>
        )}
      </div>

      <QuickView
        product={product}
        open={quickView}
        onClose={() => setQuickView(false)}
        initialColorIdx={colorIdx}
      />
    </article>
  );
}
