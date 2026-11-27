import { cn, formatPrice } from '@/lib/cn';

interface PriceProps {
  regularPrice: number | null;
  salePrice: number | null;
  className?: string;
}

/** Renders what is actually known. An unset price is never replaced with a made-up number. */
export function Price({ regularPrice, salePrice, className }: PriceProps) {
  if (regularPrice === null) {
    return <p className={cn('text-cocoa-300 text-sm italic', className)}>Price to be announced</p>;
  }
  const onSale = salePrice !== null && salePrice < regularPrice;
  const discount = onSale ? Math.round(((regularPrice - salePrice) / regularPrice) * 100) : 0;
  return (
    <p className={cn('text-cocoa-500 text-sm', className)}>
      <span className="font-medium">{formatPrice(onSale ? salePrice : regularPrice)}</span>
      {onSale && (
        <>
          <span className="text-cocoa-200 ml-2 line-through">{formatPrice(regularPrice)}</span>
          <span className="text-champagne-600 ml-2 text-xs">{discount}% off</span>
        </>
      )}
    </p>
  );
}
