'use client';

import {
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  ClipboardCheck,
  MapPinOff,
  PackageSearch,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import type { Stocktake, StocktakeItem, StocktakeStatus } from '@/lib/stocktakes/api';
import { resultTone, statusTone } from '@/lib/stocktakes/helpers';

/** The status of a stocktake as a badge (text and colour, never colour alone). */
export function StocktakeStatusBadge({ status }: { status: StocktakeStatus }) {
  const { t } = useI18n();
  return (
    <Badge tone={statusTone(status)} icon={ClipboardCheck}>
      {t(`stocktakes.status.${status}`)}
    </Badge>
  );
}

const RESULT_ICON = {
  pending: CircleDashed,
  found: CircleCheck,
  missing: CircleX,
  unexpected: PackageSearch,
  unknown: CircleHelp,
} as const;

/** An item's result, with "Misplaced" for an asset found at another place. */
export function ResultBadge({ item }: { item: Pick<StocktakeItem, 'result' | 'misplaced'> }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge tone={resultTone(item)} icon={RESULT_ICON[item.result]}>
        {t(`stocktakes.items.result.${item.result}`)}
      </Badge>
      {item.misplaced ? (
        <Badge tone="warning" icon={MapPinOff}>
          {t('stocktakes.items.misplaced')}
        </Badge>
      ) : null}
    </span>
  );
}

/** The counted share as a bar with its percentage in text. */
export function ProgressBar({
  percent,
  label,
  className,
}: {
  percent: number;
  /** Accessible name of the bar. */
  label: string;
  className?: string;
}) {
  const { t } = useI18n();
  const value = Math.max(0, Math.min(100, percent));
  return (
    <span className={cn('inline-flex min-w-28 items-center gap-2', className)}>
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-1.5 w-20 overflow-hidden rounded-full bg-sunken"
      >
        <span className="block h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
      </span>
      <span className="text-sm tabular-nums">
        {t('stocktakes.progressLabel', { percent: value })}
      </span>
    </span>
  );
}

/** What a stocktake counts: "Room 101 and everything in it · Category: Laptop". */
export function useScopeText(): (s: Stocktake) => string {
  const { t } = useI18n();
  return (s) => {
    const parts: string[] = [];
    if (s.location_name) {
      parts.push(
        t(
          s.include_sublocations ? 'stocktakes.scope.locationWithin' : 'stocktakes.scope.location',
          {
            name: s.location_name,
          },
        ),
      );
    }
    if (s.saved_view_id) {
      parts.push(
        s.saved_view_name
          ? t('stocktakes.scope.view', { name: s.saved_view_name })
          : t('stocktakes.scope.viewHidden'),
      );
    }
    if (s.category_name) parts.push(t('stocktakes.scope.category', { name: s.category_name }));
    return parts.join(t('stocktakes.scope.separator'));
  };
}
