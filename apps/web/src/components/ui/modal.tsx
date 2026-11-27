'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Overlay } from './overlay';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

export function Modal({ open, onClose, title, children, footer, className }: ModalProps) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      label={title}
      className="backdrop:animate-fade-in open:animate-rise-in m-auto w-full max-w-lg"
    >
      <div className={cn('bg-ivory-50 shadow-lift', className)}>
        <header className="border-cocoa-100 flex items-start justify-between gap-6 border-b px-8 pb-5 pt-7">
          <h2 className="text-2xl">{title}</h2>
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
        <div className="px-8 py-6 text-sm leading-relaxed">{children}</div>
        {footer && (
          <footer className="border-cocoa-100 flex justify-end gap-3 border-t px-8 py-5">
            {footer}
          </footer>
        )}
      </div>
    </Overlay>
  );
}
