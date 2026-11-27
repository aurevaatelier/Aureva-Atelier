'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ANNOUNCEMENTS } from '@/lib/site';

/**
 * Desktop: all messages side by side. Mobile: one message at a time, cross-fading every 5s
 * so long copy never wraps or crowds the header.
 */
export function AnnouncementBar() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setActive((i) => (i + 1) % ANNOUNCEMENTS.length), 5000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="bg-cocoa-600 text-ivory-100" role="region" aria-label="Announcements">
      <div className="container-luxe relative flex h-9 items-center justify-center">
        {/* Desktop */}
        <ul className="hidden items-center gap-6 md:flex">
          {ANNOUNCEMENTS.map((a, i) => (
            <li key={a.text} className="flex items-center gap-6">
              {i > 0 && <span aria-hidden className="bg-champagne-400 size-1 rotate-45" />}
              <Link
                href={a.href}
                className="tracking-luxe hover:text-champagne-200 text-[10px] font-medium uppercase transition-colors"
              >
                {a.text}
              </Link>
            </li>
          ))}
        </ul>
        {/* Mobile */}
        <div className="relative h-full w-full md:hidden" aria-live="polite">
          {ANNOUNCEMENTS.map((a, i) => (
            <Link
              key={a.text}
              href={a.href}
              tabIndex={i === active ? 0 : -1}
              aria-hidden={i !== active}
              className={`absolute inset-0 flex items-center justify-center px-2 text-center text-[10px] font-medium uppercase leading-tight tracking-wider transition-opacity duration-500 ${
                i === active ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
            >
              {a.text}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
