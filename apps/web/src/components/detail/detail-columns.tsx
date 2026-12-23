'use client';

import type { CSSProperties, ReactNode } from 'react';

/**
 * The two-column overview of a detail page (layout of 2026-12-23): from `lg` the main column
 * (3fr) and the side column (2fr) next to each other, each card of `side` in its own row of the
 * side column; below `lg` one column of at most `max-w-3xl`. The grid places the parts, so the
 * reading order is the same at every width: the first `sideBefore` side cards, the main column,
 * then the other side cards. Logical properties only: in Arabic the side column is on the left by
 * itself. A side card that renders nothing takes no space.
 */
export function DetailColumns({
  main,
  side,
  sideBefore = 0,
  testId,
}: {
  main: ReactNode;
  side: readonly ReactNode[];
  /** How many side cards come before the main column on a narrow screen. */
  sideBefore?: number;
  testId?: string;
}) {
  const rows = side.length;
  const sideCell = (node: ReactNode, index: number) => (
    <div
      key={index}
      className="empty:hidden lg:col-start-2 lg:row-start-(--detail-row)"
      style={{ '--detail-row': index + 1 } as CSSProperties}
    >
      {node}
    </div>
  );
  return (
    <div
      data-testid={testId}
      className="grid max-w-3xl grid-cols-1 items-start gap-4 lg:max-w-none lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-(--detail-rows)"
      style={{ '--detail-rows': `repeat(${rows}, auto) 1fr` } as CSSProperties}
    >
      {side.slice(0, sideBefore).map((node, index) => sideCell(node, index))}
      <div
        className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-(--detail-span) lg:row-start-1"
        style={{ '--detail-span': rows + 1 } as CSSProperties}
      >
        {main}
      </div>
      {side.slice(sideBefore).map((node, index) => sideCell(node, index + sideBefore))}
    </div>
  );
}
