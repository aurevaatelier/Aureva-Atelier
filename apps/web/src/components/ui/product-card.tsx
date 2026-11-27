import Image from 'next/image';
import Link from 'next/link';
import { cn, formatPrice } from '@/lib/cn';

export interface ProductCardProps {
  href: string;
  name: string;
  imageUrl: string;
  hoverImageUrl?: string;
  /** integer paise */
  price: number;
  /** integer paise; shows strike-through + discount when higher than price */
  compareAtPrice?: number;
  craft?: string;
  badge?: string;
  className?: string;
}

export function ProductCard({
  href,
  name,
  imageUrl,
  hoverImageUrl,
  price,
  compareAtPrice,
  craft,
  badge,
  className,
}: ProductCardProps) {
  const discount =
    compareAtPrice && compareAtPrice > price
      ? Math.round(((compareAtPrice - price) / compareAtPrice) * 100)
      : 0;

  return (
    <article className={cn('group relative', className)}>
      <Link href={href} className="block focus-visible:outline-offset-4">
        <div className="bg-ivory-300 relative aspect-[3/4] overflow-hidden">
          <Image
            src={imageUrl}
            alt={name}
            fill
            sizes="(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw"
            className={cn(
              'object-cover transition-all duration-700 ease-out',
              hoverImageUrl ? 'group-hover:opacity-0' : 'group-hover:scale-[1.04]',
            )}
          />
          {hoverImageUrl && (
            <Image
              src={hoverImageUrl}
              alt=""
              fill
              sizes="(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw"
              className="object-cover opacity-0 transition-opacity duration-700 group-hover:opacity-100"
            />
          )}
          {badge && (
            <span className="bg-ivory-50/90 tracking-luxe text-cocoa-500 absolute left-3 top-3 px-3 py-1 text-[10px] font-medium uppercase">
              {badge}
            </span>
          )}
        </div>
        <div className="pt-4 text-center">
          {craft && <p className="eyebrow">{craft}</p>}
          <h3 className="mt-1.5 text-lg leading-snug">{name}</h3>
          <p className="text-cocoa-500 mt-2 text-sm">
            <span className="font-medium">{formatPrice(price)}</span>
            {discount > 0 && compareAtPrice && (
              <>
                <span className="text-cocoa-200 ml-2 line-through">
                  {formatPrice(compareAtPrice)}
                </span>
                <span className="text-champagne-600 ml-2 text-xs">{discount}% off</span>
              </>
            )}
          </p>
        </div>
      </Link>
    </article>
  );
}
