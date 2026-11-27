'use client';

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PublicHomepage } from '@aureva/shared';

export type Announcement = PublicHomepage['announcements'][number];

// The admin homepage preview shows DRAFT announcements in the real bar without publishing them.
let previewItems: Announcement[] | null = null;
const listeners = new Set<() => void>();
export function setAnnouncementPreview(items: Announcement[] | null) {
  previewItems = items;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function Item({
  a,
  className,
  ...rest
}: {
  a: Announcement;
  className: string;
  tabIndex?: number;
  'aria-hidden'?: boolean;
}) {
  return a.href ? (
    <Link href={a.href} className={className} {...rest}>
      {a.text}
    </Link>
  ) : (
    <span className={className} {...rest}>
      {a.text}
    </span>
  );
}

/**
 * Announcements are managed in the admin (Homepage Management > Announcement bar) and only the
 * published, active ones arrive here. Offers that depend on checkout settings (the free-shipping
 * amount) are filled in by the API from the live configuration, never typed in by hand.
 *
 * Desktop: all messages side by side. Mobile: one message at a time, cross-fading every 5s
 * so long copy never wraps or crowds the header.
 */
export function AnnouncementBar({ items: published }: { items: Announcement[] }) {
  const preview = useSyncExternalStore(
    subscribe,
    () => previewItems,
    () => null,
  );
  const items = preview ?? published;
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (items.length < 2) return;
    const id = window.setInterval(() => setActive((i) => (i + 1) % items.length), 5000);
    return () => window.clearInterval(id);
  }, [items.length]);

  if (items.length === 0) return null;
  const current = active % items.length;

  return (
    <div className="bg-cocoa-600 text-ivory-100" role="region" aria-label="Announcements">
      <div className="container-luxe relative flex h-9 items-center justify-center">
        {/* Desktop */}
        <ul className="hidden items-center gap-6 md:flex">
          {items.map((a, i) => (
            <li key={a.id} className="flex items-center gap-6">
              {i > 0 && <span aria-hidden className="bg-champagne-400 size-1 rotate-45" />}
              <Item
                a={a}
                className="tracking-luxe hover:text-champagne-200 text-[10px] font-medium uppercase transition-colors"
              />
            </li>
          ))}
        </ul>
        {/* Mobile */}
        <div className="relative h-full w-full md:hidden" aria-live="polite">
          {items.map((a, i) => (
            <Item
              key={a.id}
              a={a}
              tabIndex={i === current ? 0 : -1}
              aria-hidden={i !== current}
              className={`absolute inset-0 flex items-center justify-center px-2 text-center text-[10px] font-medium uppercase leading-tight tracking-wider transition-opacity duration-500 ${
                i === current ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
