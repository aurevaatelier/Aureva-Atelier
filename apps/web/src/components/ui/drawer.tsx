'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Overlay } from './overlay';

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: 'left' | 'right';
  children: ReactNode;
  footer?: ReactNode;
}

export function Drawer({ open, onClose, title, side = 'right', children, footer }: DrawerProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={title}
      className={cn(
        'fixed inset-y-0 h-dvh w-full max-w-md',
        side === 'right'
          ? 'open:animate-slide-in-right left-auto right-0'
          : 'open:animate-slide-in-left left-0 right-auto',
      )}
    >
      <div className="bg-ivory-50 shadow-lift flex h-dvh flex-col">
        <header className="border-cocoa-100 flex items-center justify-between border-b px-6 py-5">
          <h2 className="text-xl">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-cocoa-300 hover:text-cocoa-600 -mr-2 p-2 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
              <path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="1.25" />
            </svg>
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-6">{children}</div>
        {footer && <footer className="border-cocoa-100 border-t px-6 py-5">{footer}</footer>}
      </div>
    </Overlay>
  );
}
