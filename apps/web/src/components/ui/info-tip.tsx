'use client';

import { Info } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface InfoTipProps {
  /** The button's accessible name, e.g. "About these numbers". */
  label: string;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}

/**
 * A small "i" button that opens a short explanation next to a heading. A click or tap toggles it (a hover tooltip
 * does not reach touch screens); Escape and a click elsewhere close it, and the button stays reachable by keyboard.
 * The panel is placed against the nearest positioned ancestor (give the row it sits in `relative`), so it can start
 * at the row's edge and never run off a narrow screen.
 */
export function InfoTip({ label, children, className, 'data-testid': testId }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span ref={root} className={cn('inline-flex', className)}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:bg-sunken hover:text-text"
      >
        <Info aria-hidden className="size-4" />
      </button>
      {open ? (
        <div
          id={panelId}
          data-testid={testId}
          className="absolute top-full start-0 z-(--z-popover) mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-surface p-3 text-sm text-text shadow-md"
        >
          {children}
        </div>
      ) : null}
    </span>
  );
}
