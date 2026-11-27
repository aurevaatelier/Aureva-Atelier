'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/**
 * Renders its children on customer-facing routes only. The admin console has its own header and
 * must not inherit the storefront navigation. `/admin/preview/*` shows a storefront product page
 * exactly as customers see it, so it keeps the storefront chrome.
 *
 * usePathname is known on the server too, so this never causes a hydration mismatch or a flash.
 */
export function StorefrontOnly({ children }: { children: ReactNode }) {
  const path = usePathname() ?? '';
  const adminConsole =
    path === '/admin' || (path.startsWith('/admin/') && !path.startsWith('/admin/preview'));
  return adminConsole ? null : <>{children}</>;
}
