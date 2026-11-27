'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { ORDER_STATUS_LABEL, type OrderStatus } from '@aureva/shared';
import { useAuth } from '@/components/providers/auth-provider';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';

export const statusLabel = (s: string) => ORDER_STATUS_LABEL[s as OrderStatus] ?? s;

const TONE: Record<string, string> = {
  CANCELLED: 'bg-danger/10 text-danger',
  RETURN_REJECTED: 'bg-danger/10 text-danger',
  DELIVERED: 'bg-success/10 text-success',
  RETURNED: 'bg-cocoa-100 text-cocoa-500',
  RETURN_REQUESTED: 'bg-champagne-100 text-champagne-700',
  RETURN_APPROVED: 'bg-champagne-100 text-champagne-700',
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        'tracking-luxe inline-block px-2.5 py-1 text-[10px] font-medium uppercase',
        TONE[status] ?? 'bg-ivory-300 text-cocoa-500',
        className,
      )}
    >
      {statusLabel(status)}
    </span>
  );
}

export const PAYMENT_LABEL: Record<string, string> = {
  PENDING: 'Payment pending',
  AUTHORIZED: 'Authorised',
  PAID: 'Paid',
  FAILED: 'Not charged',
  REFUNDED: 'Refunded',
};

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const dateOnly = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });

/** Orders live behind sign-in: send guests to the account page and back here afterwards. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready && !user) {
      router.replace(`/account?next=${encodeURIComponent(window.location.pathname)}`);
    }
  }, [ready, user, router]);
  if (!ready || !user) return <PageSkeleton />;
  return <>{children}</>;
}

export function PageSkeleton() {
  return (
    <div className="container-luxe py-16" role="status" aria-label="Loading">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="mt-4 h-10 w-64" />
      <Skeleton className="mt-10 h-40 w-full" />
    </div>
  );
}

export function PageShell({
  eyebrow,
  title,
  back,
  children,
}: {
  eyebrow: string;
  title: string;
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section>
      {back && (
        <Link
          href={back.href}
          className="tracking-luxe text-cocoa-300 hover:text-cocoa-600 block w-fit text-[11px] uppercase leading-normal transition-colors"
        >
          ← {back.label}
        </Link>
      )}
      <p className={cn('eyebrow', back && 'mt-6')}>{eyebrow}</p>
      <h1 className="mt-2 text-4xl sm:text-5xl">{title}</h1>
      <div className="mt-10">{children}</div>
    </section>
  );
}

export function Callout({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error';
  children: ReactNode;
}) {
  return (
    <p
      role={tone === 'error' ? 'alert' : undefined}
      className={cn(
        'border px-4 py-3 text-sm',
        tone === 'error'
          ? 'border-danger/30 bg-danger/5 text-danger'
          : 'border-cocoa-100 bg-ivory-100 text-cocoa-500',
      )}
    >
      {children}
    </p>
  );
}
