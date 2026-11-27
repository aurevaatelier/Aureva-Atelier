import Link from 'next/link';
import type { ListingItem } from '@aureva/shared';
import { ProductCard } from '@/components/product/product-card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toSearchString, type ListingParams } from '@/lib/listing';

export function ListingGrid({ items }: { items: ListingItem[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-12 sm:gap-x-6 xl:grid-cols-3 2xl:grid-cols-4">
      {items.map(({ product, colorSlug }, i) => (
        <li key={`${product.id}-${colorSlug}`}>
          <ProductCard product={product} colorSlug={colorSlug} priority={i < 3} />
        </li>
      ))}
    </ul>
  );
}

export function Pagination({
  basePath,
  params,
  defaultSort,
  page,
  totalPages,
}: {
  basePath: string;
  params: ListingParams;
  defaultSort: string;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) return null;
  const href = (n: number) => `${basePath}${toSearchString({ ...params, page: n }, defaultSort)}`;
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === totalPages || Math.abs(n - page) <= 1,
  );
  const cell = 'flex size-11 items-center justify-center border text-sm transition-colors';
  return (
    <nav aria-label="Pagination" className="mt-16 flex flex-wrap items-center justify-center gap-2">
      {page > 1 && (
        <Link
          href={href(page - 1)}
          rel="prev"
          className={`${cell} border-cocoa-100 hover:border-champagne-400`}
          aria-label="Previous page"
        >
          ‹
        </Link>
      )}
      {pages.map((n, i) => (
        <span key={n} className="flex items-center gap-2">
          {i > 0 && pages[i - 1] !== n - 1 && <span className="text-cocoa-300">…</span>}
          <Link
            href={href(n)}
            aria-current={n === page ? 'page' : undefined}
            aria-label={`Page ${n}`}
            className={`${cell} ${n === page ? 'border-cocoa-500 bg-cocoa-500 text-ivory-50' : 'border-cocoa-100 text-cocoa-500 hover:border-champagne-400'}`}
          >
            {n}
          </Link>
        </span>
      ))}
      {page < totalPages && (
        <Link
          href={href(page + 1)}
          rel="next"
          className={`${cell} border-cocoa-100 hover:border-champagne-400`}
          aria-label="Next page"
        >
          ›
        </Link>
      )}
    </nav>
  );
}

export function EmptyState({
  title,
  body,
  clearHref,
  children,
}: {
  title: string;
  body: string;
  clearHref?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="border-cocoa-100 mx-auto max-w-lg border border-dashed px-6 py-20 text-center">
      <p className="font-display text-cocoa-600 text-3xl">{title}</p>
      <p className="text-cocoa-400 mt-3 text-sm leading-relaxed">{body}</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {clearHref && (
          <Link href={clearHref}>
            <Button variant="secondary">Clear filters</Button>
          </Link>
        )}
        <Link href="/shop">
          <Button>Browse all products</Button>
        </Link>
      </div>
      {children}
    </div>
  );
}

export function ErrorState({ retryHref }: { retryHref: string }) {
  return (
    <div role="alert" className="border-danger/30 mx-auto max-w-lg border px-6 py-16 text-center">
      <p className="font-display text-cocoa-600 text-3xl">We couldn’t load the collection</p>
      <p className="text-cocoa-400 mt-3 text-sm">
        Something went wrong on our side. Please try again in a moment.
      </p>
      <Link href={retryHref} className="mt-8 inline-block">
        <Button>Try again</Button>
      </Link>
    </div>
  );
}

export function CatalogSkeleton() {
  return (
    <div className="container-luxe pb-24" aria-busy="true" aria-label="Loading products">
      <Skeleton className="my-4 h-10 w-full" />
      <div className="grid gap-10 pt-8 lg:grid-cols-[15rem_1fr] lg:gap-14">
        <div className="hidden space-y-6 lg:block">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-3">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ))}
        </div>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-12 sm:gap-x-6 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i}>
              <div className="w-full">
                <Skeleton className="aspect-[3/4] w-full" />
                <Skeleton className="mx-auto mt-4 h-3 w-1/3" />
                <Skeleton className="mx-auto mt-3 h-4 w-4/5" />
                <Skeleton className="mx-auto mt-3 h-4 w-1/4" />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
