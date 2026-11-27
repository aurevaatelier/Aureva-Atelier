'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProductSummary } from '@aureva/shared';
import { CloseIcon, HeartIcon } from '@/components/icons';
import { useWishlist } from '@/components/providers/wishlist-provider';
import { Button } from '@/components/ui/button';
import { Overlay } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';
import { pickableSize, productHref, stockLabel, swatchBackground } from '@/lib/catalog';
import { Price } from './price';

interface QuickViewProps {
  product: ProductSummary;
  open: boolean;
  onClose: () => void;
  initialColorIdx?: number;
}

export function QuickView({ product, open, onClose, initialColorIdx = 0 }: QuickViewProps) {
  const [colorIdx, setColorIdx] = useState(initialColorIdx);
  const [size, setSize] = useState<string | null>(null);
  const wishlist = useWishlist();

  // Reset selection each time the dialog opens.
  useEffect(() => {
    if (open) {
      setColorIdx(initialColorIdx);
      setSize(null);
    }
  }, [open, initialColorIdx]);

  const color = product.colors[colorIdx] ?? product.colors[0];
  const selected = color?.sizes.find((s) => s.size === size);
  const wished = wishlist.has(product.id);

  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={`Quick view: ${product.name}`}
      className="open:animate-rise-in m-auto w-[calc(100%-2rem)] max-w-4xl"
    >
      <div className="bg-ivory-50 shadow-lift relative grid max-h-[90dvh] overflow-y-auto md:grid-cols-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close quick view"
          className="bg-ivory-50/90 text-cocoa-400 hover:text-cocoa-700 absolute right-3 top-3 z-10 p-2 transition-colors"
        >
          <CloseIcon size={18} />
        </button>

        <div className="bg-ivory-300 relative aspect-[3/4] md:aspect-auto md:min-h-[34rem]">
          {color && (
            <Image
              key={color.imageUrl}
              src={color.imageUrl}
              alt={color.images[0]?.alt ?? product.name}
              fill
              sizes="(min-width:768px) 28rem, 90vw"
              className="animate-fade-in object-cover"
            />
          )}
        </div>

        <div className="flex flex-col p-7 md:p-10">
          {product.craft && <p className="eyebrow">{product.craft}</p>}
          <h2 className="mt-2 text-3xl leading-tight">{product.name}</h2>
          {color && <p className="text-cocoa-400 mt-1 text-sm">{color.title}</p>}
          <Price
            regularPrice={product.regularPrice}
            salePrice={product.salePrice}
            className="mt-3 text-base"
          />
          {product.shortDescription && (
            <p className="text-cocoa-400 mt-5 text-sm leading-relaxed">
              {product.shortDescription}
            </p>
          )}

          {product.colors.length > 0 && (
            <fieldset className="mt-7">
              <legend className="tracking-luxe text-cocoa-400 mb-3 text-[11px] font-medium uppercase">
                Colour · <span className="text-cocoa-600">{color?.name}</span>
              </legend>
              <div className="flex gap-3">
                {product.colors.map((c, i) => (
                  <button
                    key={c.slug}
                    type="button"
                    aria-label={c.name}
                    aria-pressed={i === colorIdx}
                    onClick={() => {
                      setColorIdx(i);
                      setSize(null);
                    }}
                    className={cn(
                      'border-cocoa-100 size-8 rounded-full border transition-all',
                      i === colorIdx &&
                        'ring-champagne-400 ring-offset-ivory-50 ring-1 ring-offset-2',
                    )}
                    style={{ background: swatchBackground(c) }}
                  />
                ))}
              </div>
            </fieldset>
          )}

          <fieldset className="mt-6">
            <legend className="tracking-luxe text-cocoa-400 mb-3 text-[11px] font-medium uppercase">
              Size{color?.sizeRange ? ` · ${color.sizeRange}` : ''}
            </legend>
            <div className="flex flex-wrap gap-2">
              {color?.sizes.map((s) => (
                <button
                  key={s.size}
                  type="button"
                  disabled={!pickableSize(s)}
                  aria-pressed={size === s.size}
                  title={!s.offered ? 'Not available in this colour' : undefined}
                  onClick={() => setSize(s.size)}
                  className={cn(
                    'h-10 min-w-11 border px-3 text-xs transition-colors',
                    size === s.size
                      ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50'
                      : 'border-cocoa-100 text-cocoa-500 hover:border-champagne-400',
                    !pickableSize(s) &&
                      'text-cocoa-200 hover:border-cocoa-100 cursor-not-allowed line-through',
                  )}
                >
                  {s.size}
                </button>
              ))}
            </div>
            {selected && (
              <p className="text-cocoa-400 mt-3 text-xs" aria-live="polite">
                {stockLabel(selected)}
              </p>
            )}
          </fieldset>

          <div className="mt-auto flex flex-wrap items-center gap-3 pt-9">
            <Link
              href={productHref(product.slug, color?.slug)}
              onClick={onClose}
              className="flex-1"
            >
              <Button className="w-full">View full details</Button>
            </Link>
            <button
              type="button"
              aria-pressed={wished}
              aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
              onClick={() => wishlist.toggle(product.id, product.name, undefined, product)}
              className={cn(
                'border-cocoa-100 hover:border-champagne-400 flex size-11 items-center justify-center border transition-colors',
                wished ? 'text-danger' : 'text-cocoa-500',
              )}
            >
              <HeartIcon filled={wished} />
            </button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}
