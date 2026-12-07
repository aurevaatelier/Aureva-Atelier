'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { signOut, useAdminSession } from '@/lib/admin-session';
import type { AdminInfo } from '@/lib/admin-session';
import { cn } from '@/lib/cn';

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  FULL_ADMIN: 'Full Admin',
  PRODUCT_ADMIN: 'Product Admin',
  ORDER_ADMIN: 'Order Admin',
  CONTENT_ADMIN: 'Content Admin',
  MANAGER: 'Manager',
  SUPPORT: 'Support',
};
export const roleLabel = (r: string) => ROLE_LABEL[r] ?? r;

/** Navigation entries, each shown only when the role grants the permission (the API enforces it too). */
const NAV: { href: string; label: string; permission?: string }[] = [
  { href: '/admin', label: 'Catalogue', permission: 'products.read' },
  { href: '/admin/orders', label: 'Orders', permission: 'orders.read' },
  { href: '/admin/reviews', label: 'Reviews', permission: 'reviews.read' },
  { href: '/admin/homepage', label: 'Homepage', permission: 'homepage.read' },
  { href: '/admin/administrators', label: 'Administrators', permission: 'administrators.manage' },
  { href: '/admin/audit', label: 'Audit log', permission: 'audit.read' },
  { href: '/admin/security', label: 'My security' },
];

/** Signed-in frame for every admin page. Unauthenticated visitors are sent to /admin/login. */
export function AdminShell({
  title,
  children,
  requires,
}: {
  title: string;
  /** Page-level permission. The server enforces it as well; this only avoids a dead-end screen. */
  requires?: string;
  children: (admin: AdminInfo) => ReactNode;
}) {
  const session = useAdminSession();
  const router = useRouter();
  const path = usePathname();

  useEffect(() => {
    if (session.status === 'anon') router.replace('/admin/login');
  }, [session.status, router]);

  if (session.status !== 'authed') return null;
  const { admin } = session;
  const allowed = !requires || admin.permissions.includes(requires);

  return (
    <section className="container-luxe py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Admin</p>
          <h1 className="mt-2 text-4xl">{title}</h1>
          <p className="text-cocoa-300 mt-1 text-xs">
            Signed in as {admin.name} ({roleLabel(admin.role)})
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            await signOut();
            router.replace('/admin/login');
          }}
        >
          Sign out
        </Button>
      </div>
      <nav aria-label="Admin sections" className="border-cocoa-100 mt-8 flex gap-8 overflow-x-auto border-b [scrollbar-width:none]">
        {NAV.filter((n) => !n.permission || admin.permissions.includes(n.permission)).map((n) => (
          <Link
            key={n.href}
            href={n.href}
            aria-current={path === n.href ? 'page' : undefined}
            className={cn(
              'tracking-luxe -mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 text-[11px] font-medium uppercase transition-colors',
              path === n.href ? 'border-champagne-400 text-cocoa-700' : 'text-cocoa-300 hover:text-cocoa-600 border-transparent',
            )}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="mt-8">
        {allowed ? children(admin) : <p role="alert" className="text-cocoa-500 text-sm">Your role does not include access to this section.</p>}
      </div>
    </section>
  );
}
