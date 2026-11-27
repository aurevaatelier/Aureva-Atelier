import { cn } from '@/lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('bg-ivory-300 relative overflow-hidden', className)}>
      <div className="via-ivory-50/70 absolute inset-0 -translate-x-full animate-[shimmer_1.6s_infinite] bg-gradient-to-r from-transparent to-transparent" />
    </div>
  );
}

export function ProductCardSkeleton() {
  return (
    <div role="status" aria-label="Loading product" className="w-full">
      <Skeleton className="aspect-[3/4] w-full" />
      <Skeleton className="mt-4 h-3 w-1/3" />
      <Skeleton className="mt-3 h-4 w-4/5" />
      <Skeleton className="mt-3 h-4 w-1/4" />
    </div>
  );
}
