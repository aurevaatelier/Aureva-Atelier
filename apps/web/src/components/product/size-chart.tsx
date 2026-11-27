'use client';

import { useState } from 'react';
import type { ProductDetail } from '@aureva/shared';
import { Modal } from '@/components/ui/modal';
import { swatchBackground } from '@/lib/catalog';

/** Size chart: the numeric size for each letter size, and which colourways are made in it. */
export function SizeChart({ product }: { product: ProductDetail }) {
  const [open, setOpen] = useState(false);
  // Measurements are shown only when the business has entered them; never guessed.
  const hasNumbers = product.sizeChart.some((r) => r.sizeNumber !== null);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="tracking-luxe text-cocoa-500 hover:text-champagne-600 inline-flex min-h-10 items-center text-[11px] font-medium uppercase underline underline-offset-4 transition-colors"
      >
        Size chart
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Size chart">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-cocoa-100 tracking-luxe text-cocoa-400 border-b text-[11px] uppercase">
                <th className="py-3 pr-4 font-medium">Size</th>
                {hasNumbers && <th className="py-3 pr-4 font-medium">Size no.</th>}
                {product.colors.map((c) => (
                  <th key={c.slug} className="px-2 py-3 text-center font-medium">
                    <span
                      className="border-cocoa-100 mx-auto block size-4 rounded-full border"
                      style={{ background: swatchBackground(c) }}
                      title={c.name}
                    />
                    <span className="sr-only">{c.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {product.sizeChart.map((row) => (
                <tr key={row.size} className="border-cocoa-100/70 border-b last:border-0">
                  <th scope="row" className="font-display text-cocoa-600 py-3 pr-4 text-xl">
                    {row.size}
                  </th>
                  {hasNumbers && <td className="py-3 pr-4">{row.sizeNumber ?? '—'}</td>}
                  {product.colors.map((c) => {
                    const offered = c.sizes.find((s) => s.size === row.size)?.offered;
                    return (
                      <td key={c.slug} className="px-2 py-3 text-center">
                        <span aria-label={offered ? 'Available' : 'Not available'}>
                          {offered ? (
                            <span className="text-champagne-600">●</span>
                          ) : (
                            <span className="text-cocoa-200">—</span>
                          )}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!hasNumbers && (
          <p className="text-cocoa-400 mb-4 text-sm">
            Detailed measurements for this style are being finalised. The table shows which sizes
            each colour is made in.
          </p>
        )}
        <p className="text-cocoa-400 mt-5 text-xs leading-relaxed">
          ● means the colour is made in that size. Colours:{' '}
          {product.colors.map((c) => `${c.name} (${c.sizeRange ?? '—'})`).join(' · ')}.
        </p>
      </Modal>
    </>
  );
}
