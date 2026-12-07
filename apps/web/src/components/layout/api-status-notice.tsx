'use client';

import { useSyncExternalStore } from 'react';
import { isApiSlow, onApiSlowChange } from '@/lib/resilient-fetch';

/** Explains a long wait instead of leaving the visitor looking at a spinner. */
export function ApiStatusNotice() {
  const slow = useSyncExternalStore(onApiSlowChange, isApiSlow, () => false);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 px-4">
      {slow && (
        <p className="bg-cocoa-800 text-ivory-50 shadow-soft mx-auto max-w-md px-5 py-3 text-center text-sm">
          Our server is waking up. This can take up to a minute.
        </p>
      )}
    </div>
  );
}
