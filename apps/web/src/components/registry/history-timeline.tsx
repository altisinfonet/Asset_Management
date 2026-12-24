'use client';

import {
  Archive,
  ArrowRightLeft,
  BadgeCheck,
  CheckCheck,
  LogIn,
  LogOut,
  MapPin,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Tag,
  TriangleAlert,
  Undo2,
  Upload,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Fragment } from 'react';
import { EventPhotos } from '@/components/files/custody-photos';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n, type Translator } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { labelsApi } from '@/lib/labels/api';
import type { HistoryEvent } from '@/lib/registry/types';
import { routes } from '@/lib/routes';

type EventType = HistoryEvent['event_type'];

const ICONS: Record<EventType, LucideIcon> = {
  created: Plus,
  updated: Pencil,
  status_changed: Tag,
  location_changed: MapPin,
  checked_out: LogOut,
  checked_in: LogIn,
  transferred: ArrowRightLeft,
  repair_opened: Wrench,
  repair_completed: Wrench,
  archived: Archive,
  restored: RotateCcw,
  label_printed: Printer,
  imported: Upload,
  custody_undone: Undo2,
  receipt_confirmed: BadgeCheck,
  receipt_reported: TriangleAlert,
  receipt_sorted: CheckCheck,
};

/** The groups of the "event type" filter, each a set of the API's `event_type` values. */
export const HISTORY_FILTERS = {
  all: [] as EventType[],
  custody: [
    'checked_out',
    'checked_in',
    'transferred',
    'custody_undone',
    'receipt_confirmed',
    'receipt_reported',
    'receipt_sorted',
  ] as EventType[],
  changes: ['status_changed', 'location_changed', 'updated'] as EventType[],
  repairs: ['repair_opened', 'repair_completed'] as EventType[],
  lifecycle: ['created', 'archived', 'restored', 'imported', 'label_printed'] as EventType[],
};
export type HistoryFilter = keyof typeof HISTORY_FILTERS;

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type TFn = Translator['t'];

/** Column names an `updated` event may list, mapped to the field's label in the asset form. */
const FIELD_ALIASES: Record<string, string> = {
  purchase_cost: 'cost',
  purchase_cost_minor: 'cost',
  currency: 'cost',
  residual_value_minor: 'residual_value',
};
const FIELD_LABELS = [
  'category_id',
  'model_id',
  'name',
  'asset_tag',
  'serial',
  'status_id',
  'location_id',
  'department_id',
  'purchase_date',
  'cost',
  'vendor_id',
  'order_number',
  'warranty_end',
  'depreciation_months',
  'residual_value',
  'notes',
  'image_attachment_id',
] as const;

function fieldNames(fields: unknown, t: TFn): string[] {
  if (!Array.isArray(fields)) return [];
  const names = fields.filter(isText).map((raw) => {
    const field = FIELD_ALIASES[raw] ?? raw;
    if (field === 'custom_data') return t('history.customFields');
    if (field === 'parent_asset_id') return t('history.parentAsset');
    const known = FIELD_LABELS.find((key) => key === field);
    return known ? t(`assetForm.fieldNames.${known}`) : null;
  });
  return [...new Set(names.filter(isText))];
}

export interface EventText {
  /** What happened, in one sentence. */
  sentence: string;
  /** Its details, each shown after a "·"; nothing the sentence already says. */
  details: string[];
}

/**
 * One event in words, from its `event_type` and the documented shapes of its `payload`. The API's
 * `summary` is not shown: it is English only and says the same again. `templateName` turns a label
 * template key into its catalogue name; a key with no known name is left out.
 */
export function describeEvent(
  event: Pick<HistoryEvent, 'event_type' | 'payload'>,
  t: TFn,
  formatDate: Translator['formatDate'],
  templateName?: (key: string) => string | undefined,
): EventText {
  const p = event.payload ?? {};
  const details: string[] = [];
  const add = (value: unknown) => {
    if (isText(value)) details.push(value);
  };
  const day = (value: string) => formatDate(`${value}T00:00:00Z`, { timeZone: 'UTC' });
  const arrow = (from: unknown, to: unknown) =>
    isText(from) && isText(to) ? `${from} → ${to}` : null;
  const status = (value: unknown) => {
    if (!isRecord(value)) return;
    const line = arrow(value.from ?? value.from_name, value.to ?? value.to_name);
    if (line) details.push(t('history.statusLine', { change: line }));
  };
  const nameOf = (value: unknown) => (isRecord(value) && isText(value.name) ? value.name : null);
  // a Snipe-IT history row carries `target` where a custody action carries `target_name`
  const holder = isText(p.target_name) ? p.target_name : isText(p.target) ? p.target : null;
  let sentence: string = t(`assetView.events.${event.event_type}`);

  switch (event.event_type) {
    case 'created':
      sentence = t(p.cloned_from ? 'history.sentence.createdCopy' : 'history.sentence.created', {
        product: t('app.name'),
      });
      break;
    case 'updated':
      if (isRecord(p.loan_extended)) {
        sentence = t('history.sentence.loanExtended');
        if (isText(p.loan_extended.to)) {
          details.push(t('history.due', { date: day(p.loan_extended.to) }));
        }
      } else {
        const names = fieldNames(p.fields, t);
        if (names.length > 0) details.push(names.join(', '));
      }
      break;
    case 'status_changed':
      if (p.action === 'lost') sentence = t('history.sentence.markedLost');
      if (p.action === 'found') sentence = t('history.sentence.markedFound');
      add(arrow(p.from_name, p.to_name));
      break;
    case 'location_changed': {
      // `null` ids mean no location; the API's stand-in name for them is English only
      const place = (id: unknown, name: unknown) => (id === null ? t('history.noLocation') : name);
      add(arrow(place(p.from, p.from_name), place(p.to, p.to_name)));
      break;
    }
    case 'checked_out':
      if (holder) {
        sentence = t(
          p.loaner_pool_id ? 'history.sentence.lentTo' : 'history.sentence.checkedOutTo',
          {
            name: holder,
          },
        );
      }
      if (isText(p.expected_return)) {
        details.push(t('history.due', { date: day(p.expected_return) }));
      }
      status(p.status);
      break;
    case 'checked_in':
      if (holder) sentence = t('history.sentence.checkedInFrom', { name: holder });
      if (isText(p.condition)) {
        details.push(
          t('custody.conditionNamed', {
            condition: t(`custody.conditions.${p.condition as 'good'}`),
          }),
        );
      }
      status(p.status);
      break;
    case 'transferred': {
      const from = nameOf(p.from);
      const to = nameOf(p.to);
      if (to) {
        sentence = from
          ? t('history.sentence.transferredFromTo', { from, to })
          : t('history.sentence.transferredTo', { name: to });
      }
      if (isText(p.reason)) details.push(t('history.reason', { reason: p.reason }));
      status(p.status);
      break;
    }
    case 'custody_undone': {
      const key = {
        checkout: 'history.sentence.undoneCheckout',
        checkin: 'history.sentence.undoneCheckin',
        transfer: 'history.sentence.undoneTransfer',
      } as const;
      if (p.undone === 'checkout' || p.undone === 'checkin' || p.undone === 'transfer') {
        sentence = t(key[p.undone]);
      }
      add(holder);
      status(p.status);
      break;
    }
    case 'repair_opened':
    case 'repair_completed':
      if (p.outcome === 'cancelled') sentence = t('history.sentence.repairCancelled');
      add(p.title);
      break;
    case 'archived':
      if (isRecord(p.disposal)) {
        sentence = t('history.sentence.disposed');
        if (isText(p.disposal.reason)) {
          details.push(t(`lifecycle.dispose.reasons.${p.disposal.reason as 'sold'}`));
        }
        add(p.disposal.note);
      }
      break;
    case 'receipt_confirmed':
    case 'receipt_reported': {
      const answer = event.event_type === 'receipt_confirmed' ? 'confirmed' : 'reported';
      if (p.via === 'email') sentence = t(`history.sentence.${answer}ByEmail`);
      else if (p.via === 'on_the_spot') {
        sentence = t(`history.sentence.${answer}OnTheSpot`, {
          device: t(p.device === 'phone' ? 'history.devicePhone' : 'history.deviceWeb'),
        });
      }
      break;
    }
    case 'label_printed':
      if (isText(p.template_key)) add(templateName?.(p.template_key));
      if (typeof p.copies === 'number' && p.copies > 1) {
        details.push(t('history.copies', { count: p.copies }));
      }
      break;
  }
  if (p.source === 'snipeit') details.push('Snipe-IT');
  if (Array.isArray(p.attachment_ids) && p.attachment_ids.length > 0) {
    details.push(t('history.photos', { count: p.attachment_ids.length }));
  }
  return { sentence, details };
}

function Separator() {
  return (
    <span aria-hidden className="text-muted">
      {' · '}
    </span>
  );
}

/**
 * One line of a timeline: icon, the sentence with its details, and on the right who did it and the
 * time (under the sentence on a phone). The note and the photo thumbnails (B.45) follow underneath.
 * `dayHeading` is set on the first event of a day; `showAsset` adds the asset (tag, linked) for a
 * per-person timeline.
 */
export function HistoryEventItem({
  event,
  showAsset,
  dayHeading,
  templateName,
}: {
  event: HistoryEvent;
  showAsset?: boolean;
  dayHeading?: string;
  templateName?: (key: string) => string | undefined;
}) {
  const { t, formatDate, formatDateTime } = useI18n();
  const Icon = ICONS[event.event_type] ?? Pencil;
  const { sentence, details } = describeEvent(event, t, formatDate, templateName);
  const note = isText(event.payload?.note) ? event.payload.note : null;
  // a Snipe-IT row names who did it over there in `by`
  const actor =
    event.actor?.display_name ??
    (isText(event.payload?.by) ? event.payload.by : null) ??
    (event.actor_type === 'system' ? t('history.system') : null);
  return (
    <li className="flex flex-col">
      {dayHeading ? (
        <h2 className="mt-2 border-b border-border pb-1 text-sm font-semibold text-muted">
          {dayHeading}
        </h2>
      ) : null}
      <div className="flex items-start gap-3 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken text-muted">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">
          <div className="flex flex-col gap-x-4 sm:flex-row sm:items-baseline sm:justify-between">
            <p className="min-w-0 text-base wrap-anywhere">
              {showAsset ? (
                <>
                  <Link
                    href={routes.assetView(event.asset_id)}
                    className="rounded-sm font-tag text-primary-text underline underline-offset-2"
                  >
                    {event.asset_tag ?? event.asset_id.slice(0, 8)}
                  </Link>
                  <Separator />
                </>
              ) : null}
              <span className="font-medium">{sentence}</span>
              {details.map((detail, index) => (
                <Fragment key={`${index}-${detail}`}>
                  <Separator />
                  <span className="text-muted">
                    <bdi>{detail}</bdi>
                  </span>
                </Fragment>
              ))}
            </p>
            <p className="text-sm wrap-anywhere text-muted sm:max-w-[40%] sm:shrink-0 sm:text-end">
              {actor ? (
                <>
                  <bdi>{actor}</bdi>
                  <Separator />
                </>
              ) : null}
              <time dateTime={event.at}>
                {formatDateTime(event.at, { dateStyle: undefined, timeStyle: 'short' })}
              </time>
            </p>
          </div>
          {note ? <p className="text-sm wrap-anywhere text-muted">{`“${note}”`}</p> : null}
          <EventPhotos event={event} />
        </div>
      </div>
    </li>
  );
}

/** The calendar day of an instant in the viewer's time zone. */
function dayParts(value: Date, timeZone: string | undefined) {
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    timeZone,
  }).formatToParts(value);
  const part = (type: 'year' | 'month' | 'day') =>
    Number(parts.find((p) => p.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

const dayKey = ({ year, month, day }: ReturnType<typeof dayParts>) => `${year}-${month}-${day}`;

/**
 * The events in the order the API gives them (when they happened, newest first), under a heading
 * per day: Today, Yesterday, then the date in the regional format.
 */
export function HistoryList({
  events,
  label,
  showAsset,
}: {
  events: HistoryEvent[];
  label: string;
  showAsset?: boolean;
}) {
  const { t, formatDate, timeZone } = useI18n();
  const { can } = useAuth();
  // the catalogue names of the label templates, for who may read it (`asset:label`)
  const templates = useQuery({
    queryKey: ['label-templates'],
    queryFn: () => labelsApi.templates(),
    enabled: can('asset:label') && events.some((e) => e.event_type === 'label_printed'),
  });
  const templateName = (key: string) => templates.data?.find((tpl) => tpl.key === key)?.name;

  const now = dayParts(new Date(), timeZone);
  const today = dayKey(now);
  // calendar arithmetic in UTC: the day before, across months and years, whatever the DST of the zone
  const before = new Date(Date.UTC(now.year, now.month - 1, now.day - 1));
  const yesterday = dayKey({
    year: before.getUTCFullYear(),
    month: before.getUTCMonth() + 1,
    day: before.getUTCDate(),
  });
  const days = events.map((e) => dayKey(dayParts(new Date(e.at), timeZone)));
  return (
    <ol aria-label={label} className="flex flex-col">
      {events.map((event, index) => {
        const day = days[index]!;
        const heading =
          day === days[index - 1]
            ? undefined
            : day === today
              ? t('history.today')
              : day === yesterday
                ? t('history.yesterday')
                : formatDate(event.at);
        return (
          <HistoryEventItem
            key={event.id}
            event={event}
            showAsset={showAsset}
            dayHeading={heading}
            templateName={templateName}
          />
        );
      })}
    </ol>
  );
}

export interface HistoryTimelineProps {
  events: HistoryEvent[];
  loading: boolean;
  error: unknown;
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  filter: HistoryFilter;
  onFilterChange: (filter: HistoryFilter) => void;
  onRetry: () => void;
}

/**
 * Chain of custody and lifecycle events of an asset (WEB-05 History tab, design system W18): newest
 * first, one line per event under day headings. Filter by group of events; "Load more" follows the
 * cursor.
 */
export function HistoryTimeline({
  events,
  loading,
  error,
  hasMore,
  loadingMore,
  onMore,
  filter,
  onFilterChange,
  onRetry,
}: HistoryTimelineProps) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3">
      <label className="flex w-fit items-center gap-2 text-sm font-medium">
        {t('history.filter')}
        <Select
          aria-label={t('history.filter')}
          value={filter}
          onValueChange={(value) => onFilterChange(value as HistoryFilter)}
          className="w-52"
          options={(Object.keys(HISTORY_FILTERS) as HistoryFilter[]).map((key) => ({
            value: key,
            label: t(`history.filters.${key}`),
          }))}
        />
      </label>
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : error ? (
        <Banner tone="danger" action={<Button onClick={onRetry}>{t('common.retry')}</Button>}>
          {t('common.loadFailed')}
        </Banner>
      ) : events.length === 0 ? (
        <p className="text-base text-muted">
          {filter === 'all' ? t('assetView.noHistory') : t('history.noMatch')}
        </p>
      ) : (
        <HistoryList events={events} label={t('assetView.tabs.history')} />
      )}
      {hasMore ? (
        <div>
          <Button loading={loadingMore} onClick={onMore}>
            {t('assetView.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
