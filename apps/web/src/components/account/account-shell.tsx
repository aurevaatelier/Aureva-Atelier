'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/components/providers/auth-provider';
import { cn } from '@/lib/cn';

const AUTH_PAGES = ['/account/register', '/account/forgot-password', '/account/reset-password'];

const NAV = [
  { href: '/account', label: 'My Profile', exact: true },
  { href: '/account/orders', label: 'My Orders' },
  { href: '/account/addresses', label: 'My Addresses' },
  { href: '/account/reviews', label: 'My Reviews' },
  { href: '/wishlist', label: 'Wishlist' },
  { href: '/account/settings', label: 'Account Settings' },
] as const;

/**
 * Wraps every /account route. Guests and the sign-in / registration / recovery screens render as
 * they are; a signed-in customer gets the account sidebar (a scrollable tab row on phones).
 */
export function AccountShell({ children }: { children: ReactNode }) {
  const { user, ready, logout } = useAuth();
  const path = usePathname() ?? '';
  const router = useRouter();

  if (!ready || !user || AUTH_PAGES.includes(path)) return <>{children}</>;

  const active = (item: (typeof NAV)[number]) =>
    'exact' in item && item.exact
      ? path === item.href
      : path === item.href || path.startsWith(`${item.href}/`);

  return (
    // grid-cols-1 (= minmax(0,1fr)) matters on phones: without an explicit column the implicit
    // auto column grows to the tab row's full width (~700px of nowrap tabs), so the whole page
    // overflowed sideways instead of the tab row scrolling inside the screen.
    <div className="mx-auto grid w-full max-w-[1200px] grid-cols-1 gap-8 px-5 py-8 sm:px-8 lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-14 lg:px-12 lg:py-14">
      <aside aria-label="Account">
        <div className="hidden lg:block">
          <p className="eyebrow">My account</p>
          <p className="font-display text-cocoa-600 mt-2 truncate text-2xl">{user.name}</p>
          <p className="text-cocoa-300 mt-0.5 truncate text-xs">{user.email}</p>
        </div>
        <nav
          aria-label="Account sections"
          className="lg:border-cocoa-100 -mx-5 flex gap-1 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:mx-0 lg:mt-8 lg:flex-col lg:gap-0 lg:overflow-visible lg:border-t lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden"
        >
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active(item) ? 'page' : undefined}
              className={cn(
                'tracking-luxe lg:border-cocoa-100 shrink-0 whitespace-nowrap px-4 py-3 text-[11px] font-medium uppercase transition-colors lg:border-b lg:px-0 lg:py-4',
                active(item)
                  ? 'bg-cocoa-500 text-ivory-50 lg:text-champagne-600 lg:bg-transparent'
                  : 'text-cocoa-500 hover:text-champagne-600 bg-ivory-300/70 lg:bg-transparent',
              )}
            >
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            onClick={async () => {
              await logout();
              router.push('/');
            }}
            className="tracking-luxe text-cocoa-500 hover:text-danger bg-ivory-300/70 shrink-0 whitespace-nowrap px-4 py-3 text-left text-[11px] font-medium uppercase transition-colors lg:bg-transparent lg:px-0 lg:py-4"
          >
            Logout
          </button>
        </nav>
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
