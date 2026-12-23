'use client';

import {
  CalendarClock,
  CircleCheck,
  Flag as FlagIcon,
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
    <>
      <Badge tone={resultTone(item)} icon={RESULT_ICON[item.result]}>
        {t(`stocktakes.items.result.${item.result}`)}
      </Badge>
      {item.misplaced ? (
        <Badge tone="warning" icon={MapPinOff}>
          {t('stocktakes.items.misplaced')}
        </Badge>
      ) : null}
    </>
  );
}

type DetailItem = Pick<StocktakeItem, 'result' | 'unexpected_reason' | 'checked_out' | 'flagged'> &
  Partial<Pick<StocktakeItem, 'flagged_by_name'>>;

/**
 * The badges next to the result (ED-54): Overdue for a checked-out asset found here past its due
 * date, Flagged for an item flagged for review. Nothing for the other items.
 */
export function ItemBadges({ item }: { item: DetailItem }) {
  const { t } = useI18n();
  const overdue = item.result === 'unexpected' && !!item.checked_out?.overdue;
  if (!overdue && !item.flagged) return null;
  return (
    <>
      {overdue ? (
        <Badge tone="danger" icon={CalendarClock}>
          {t('stocktakes.items.overdue')}
        </Badge>
      ) : null}
      {item.flagged ? (
        <Badge
          tone="warning"
          icon={FlagIcon}
          title={
            item.flagged_by_name
              ? t('stocktakes.items.flaggedBy', { name: item.flagged_by_name })
              : undefined
          }
        >
          {t('stocktakes.items.flagged')}
        </Badge>
      ) : null}
    </>
  );
}

/**
 * Why an unexpected asset is unexpected (ED-54), as a line of text: "Checked out to Julie Dahl, due
 * Dec 10, 2026" (the due date only while not overdue: the Overdue badge says it), or "Registered
 * here" for an asset registered at the counted place. Nothing for the other items.
 */
export function ItemDetail({ item }: { item: DetailItem }) {
  const { t, formatDate } = useI18n();
  const out = item.result === 'unexpected' ? item.checked_out : null;
  const inPlace = item.result === 'unexpected' && item.unexpected_reason === 'in_place';
  if (out) {
    return (
      <span className="text-sm">
        {t('stocktakes.items.checkedOutTo', {
          holder: out.holder_name ?? t('stocktakes.items.someone'),
        })}
        {out.due_on && !out.overdue
          ? `, ${t('stocktakes.items.due', {
              date: formatDate(`${out.due_on}T00:00:00Z`, { timeZone: 'UTC' }),
            })}`
          : ''}
      </span>
    );
  }
  if (inPlace)
    return <span className="text-sm text-muted">{t('stocktakes.items.registeredHere')}</span>;
  return null;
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
