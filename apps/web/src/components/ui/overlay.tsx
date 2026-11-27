'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  label: string;
  className?: string;
  children: ReactNode;
}

/**
 * Shared base for Modal and Drawer, built on the native <dialog> element:
 * gives us a real focus trap, ESC handling, inert background and aria-modal for free.
 */
export function Overlay({ open, onClose, label, className, children }: OverlayProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself) dismisses.
        if (e.target === ref.current) onClose();
      }}
      className={className}
    >
      {open ? children : null}
    </dialog>
  );
}
