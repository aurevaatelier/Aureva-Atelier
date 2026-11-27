'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { BagIcon, HeartIcon, MenuIcon, SearchIcon, UserIcon } from '@/components/icons';
import { useCart } from '@/components/providers/cart-provider';
import { useWishlist } from '@/components/providers/wishlist-provider';
import { Drawer } from '@/components/ui/drawer';
import { Overlay } from '@/components/ui/overlay';
import { NAV_LINKS } from '@/lib/site';
import { SearchPanel } from '@/components/search/search-panel';
import { AnnouncementBar } from './announcement-bar';
import type { Announcement } from './announcement-bar';

const iconBtn = 'relative p-2.5 text-cocoa-500 transition-colors hover:text-champagne-500';

function IconLink({
  href,
  label,
  children,
  badge,
}: {
  href: string;
  label: string;
  children: ReactNode;
  badge?: number;
}) {
  return (
    <Link href={href} aria-label={label} className={iconBtn}>
      {children}
      {badge ? (
        <span className="bg-champagne-400 text-cocoa-800 absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full text-[9px] font-medium">
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

export function Header({ announcements = [] }: { announcements?: Announcement[] }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const wishlist = useWishlist();
  const cart = useCart();

  return (
    <>
      {/* Normal flow: scrolls away with the page. It is not part of the sticky element. */}
      <AnnouncementBar items={announcements} />
      {/*
        The ONLY sticky element. Its height is constant: no scroll listener, no scroll-driven
        resizing or transitions. A sticky box that changes its own height moves the document under
        the scroll position (scroll anchoring then shifts scrollY back across the threshold), which
        re-triggers the change and flickers. The solid background (no backdrop-filter) also avoids
        compositor flicker during touch scrolling.
      */}
      <header className="border-cocoa-100/70 bg-ivory sticky top-0 z-40 border-b">
        <div className="container-luxe grid h-[72px] grid-cols-[1fr_auto_1fr] items-center lg:h-24">
          <div className="flex items-center">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMenuOpen(true)}
              className={`${iconBtn} -ml-2.5 lg:hidden`}
            >
              <MenuIcon size={22} />
            </button>
            <button
              type="button"
              aria-label="Search"
              onClick={() => setSearchOpen(true)}
              className={`${iconBtn} hidden lg:block`}
            >
              <SearchIcon />
            </button>
          </div>

          <Link href="/" aria-label="Aureva Atelier home" className="block">
            <Image
              // Mark + wordmark only, cut from the original artwork at full resolution. The tagline is
              // too small to read at header size, so it is shown as live text in the footer instead.
              src="/brand/aureva-logo-mark.png"
              alt="Aureva Atelier"
              width={666}
              height={753}
              priority
              className="h-[52px] w-auto sm:h-14 lg:h-[80px]"
            />
          </Link>

          <div className="flex items-center justify-end">
            <button
              type="button"
              aria-label="Search"
              onClick={() => setSearchOpen(true)}
              className={`${iconBtn} lg:hidden`}
            >
              <SearchIcon />
            </button>
            <span className="hidden sm:block">
              <IconLink href="/account" label="Account">
                <UserIcon />
              </IconLink>
            </span>
            <IconLink
              href="/wishlist"
              label={`Wishlist (${wishlist.count})`}
              badge={wishlist.count}
            >
              <HeartIcon />
            </IconLink>
            <button
              type="button"
              aria-label={`Open bag (${cart.count})`}
              onClick={cart.openBag}
              className={`${iconBtn} -mr-2.5`}
            >
              <BagIcon />
              {cart.count > 0 && (
                <span className="bg-champagne-400 text-cocoa-800 absolute right-0.5 top-0.5 flex size-4 items-center justify-center rounded-full text-[9px] font-medium">
                  {cart.count}
                </span>
              )}
            </button>
          </div>
        </div>

        <nav aria-label="Primary" className="border-cocoa-100/60 border-t">
          <ul className="container-luxe flex min-h-12 flex-wrap items-center justify-center gap-x-5 gap-y-0.5 py-1.5 lg:h-12 lg:min-h-0 lg:flex-nowrap lg:gap-12 lg:py-0">
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={pathname === l.href ? 'page' : undefined}
                  className={`tracking-luxe group relative block whitespace-nowrap py-2 text-[10px] font-medium uppercase transition-colors sm:text-[11px] ${pathname === l.href ? 'text-cocoa-800' : 'text-cocoa-500 hover:text-cocoa-800'}`}
                >
                  {l.label}
                  <span
                    aria-hidden
                    className={`bg-champagne-400 absolute inset-x-0 bottom-0 h-px origin-center transition-transform duration-300 ${pathname === l.href ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100'}`}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Mobile navigation */}
        <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} title="Menu" side="left">
          <nav aria-label="Mobile" className="flex flex-col">
            {NAV_LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setMenuOpen(false)}
                className="border-cocoa-100 font-display text-cocoa-600 hover:text-champagne-500 border-b py-4 text-2xl transition-colors"
              >
                {l.label}
              </Link>
            ))}
            <Link
              href="/account"
              onClick={() => setMenuOpen(false)}
              className="tracking-luxe text-cocoa-400 mt-8 flex items-center gap-3 text-xs uppercase"
            >
              <UserIcon size={18} /> Account
            </Link>
          </nav>
        </Drawer>

        {/* Search */}
        <Overlay
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          label="Search"
          className="open:animate-fade-in w-full"
        >
          <SearchPanel onClose={() => setSearchOpen(false)} />
        </Overlay>
      </header>
    </>
  );
}
