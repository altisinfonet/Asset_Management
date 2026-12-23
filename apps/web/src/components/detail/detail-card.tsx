'use client';

import type { LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** The surface of a card on a detail page: border, surface background, rounded, padding. */
export const detailCardClass = 'flex flex-col gap-2 rounded-lg border border-border bg-surface p-4';

/**
 * A section of a detail page as a card (layout of 2026-12-23, first on the asset page): an `h2`
 * heading with an optional icon, then the content. The region is named by its heading.
 */
export function DetailCard({
  title,
  icon: Icon,
  testId,
  className,
  headingLevel = 2,
  children,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  testId?: string;
  className?: string;
  /** 3 where the page's own title is already an `h2` (inside the settings shell). */
  headingLevel?: 2 | 3;
  children: ReactNode;
}) {
  const headingId = useId();
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className={cn(detailCardClass, className)}
    >
      <Heading id={headingId} className="flex items-center gap-2 text-lg font-semibold text-text">
        {Icon ? <Icon aria-hidden className="size-4" /> : null}
        {title}
      </Heading>
      {children}
    </section>
  );
}
