'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ScrollText } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { AuditEntryDrawer } from '@/components/audit/audit-entry-drawer';
import { AuditFilters } from '@/components/audit/audit-filters';
import { useAuditLabels } from '@/components/audit/audit-labels';
import { AuditRetention } from '@/components/audit/audit-retention';
import { ExportButton } from '@/components/exports/export-button';
import { SectionHeader } from '@/components/registry/section-header';
import { SupportActorBadge } from '@/components/support/support-actor-badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { auditApi, type AuditEntry } from '@/lib/audit/api';
import { humanise } from '@/lib/audit/entities';
import {
  auditParamsFromView,
  auditQueryFromView,
  auditViewFromParams,
  hasAuditFilters,
  type AuditViewState,
} from '@/lib/audit/view';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import { routes } from '@/lib/routes';

const PAGE_SIZE = 25;

/**
 * Settings > Audit log (M5-AUD-01/02, ED-73): what people and the system did, newest first, with
 * filters kept in the address (who, kind of actor, kind of record, one record, action, dates),
 * paging by cursor, a drawer per entry with the before / after changes (secrets shown as "Hidden"),
 * the export of the filtered log (CSV or XLSX, audited as a sensitive read) and the retention.
 * Administrators, Asset managers and Auditors (`audit:read`, organisation-wide only).
 */
export function AuditLogScreen() {
  const { t, formatDateTime } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const labels = useAuditLabels();
  const [view, setView] = useState<AuditViewState>(() => auditViewFromParams(params));
  const [cursors, setCursors] = useState<string[]>([]);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const [recordName, setRecordName] = useState<string | null>(null);

  // the address follows the filters (replace: Back leaves the page as it was)
  const address = auditParamsFromView(view).toString();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).toString() === address) return;
    const base = routes.settings('audit-log');
    router.replace(address ? `${base}?${address}` : base, { scroll: false });
  }, [address, router]);

  const update = (patch: Partial<AuditViewState>) => {
    setView((current) => ({ ...current, ...patch }));
    setCursors([]);
  };

  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;
  const query = useMemo(() => auditQueryFromView(view), [view]);
  const cursor = cursors[cursors.length - 1];
  const page = useQuery({
    queryKey: ['audit-log', 'list', query, cursor ?? null],
    queryFn: () => auditApi.list({ ...query, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }),
    enabled: !badRange,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const rows = page.data?.data ?? [];
  const error = page.error ? getApi().toUiError(page.error) : null;
  const pageStart = cursors.length * PAGE_SIZE;
  // the chosen record's name: from the entry it was chosen on, else from a row of it
  const shownName =
    recordName ??
    rows.find((r) => r.entity_id === view.entityId && r.entity_name)?.entity_name ??
    null;

  const columns = useMemo<DataTableColumn<AuditEntry>[]>(
    () => [
      // who sits under when (one column), so the table fits from tablet width (768 px) up
      {
        id: 'when',
        header: t('audit.columns.whenWho'),
        maxWidth: '13rem',
        cell: (row) => (
          <span className="flex flex-col">
            <span className="whitespace-nowrap">{formatDateTime(row.at)}</span>
            <span className="flex items-center gap-1 truncate text-xs text-muted">
              {labels.actor(row)}
              <SupportActorBadge actorType={row.actor_type} />
            </span>
          </span>
        ),
      },
      {
        id: 'action',
        header: t('audit.columns.action'),
        cell: (row) => (
          <span className="flex flex-col">
            <span>{humanise(row.action)}</span>
            <span className="font-mono text-xs text-muted">{row.action}</span>
          </span>
        ),
      },
      {
        id: 'what',
        header: t('audit.columns.what'),
        maxWidth: '16rem',
        cell: (row) => labels.record(row),
      },
      {
        id: 'where',
        header: t('audit.columns.where'),
        hideBelow: 'wide',
        mono: true,
        cell: (row) => row.ip ?? '',
      },
    ],
    [formatDateTime, labels, t],
  );

  const exportQuery = { ...query };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SectionHeader
        section="audit-log"
        title={t('audit.title')}
        description={t('audit.description')}
        actions={
          <>
            <ExportButton resource="audit_log" format="csv" query={exportQuery} />
            <ExportButton resource="audit_log" format="xlsx" query={exportQuery} />
          </>
        }
      />

      <AuditRetention />

      <AuditFilters
        view={view}
        recordName={shownName}
        onChange={(patch) => {
          if ('entityId' in patch) setRecordName(null);
          update(patch);
        }}
      />

      {error ? (
        <Banner
          tone="danger"
          title={t('audit.loadFailed')}
          action={<Button onClick={() => void page.refetch()}>{t('common.retry')}</Button>}
        >
          {uiErrorText(t, error)}
        </Banner>
      ) : null}

      {/* below `md` each entry is a stacked card (the table would be cut off on a phone); the table from `md` up */}
      <AuditCards
        rows={error ? [] : rows}
        loading={page.isLoading}
        dimmed={page.isPlaceholderData}
        filtered={hasAuditFilters(view)}
        onOpen={setOpen}
      />

      <div className="hidden min-w-0 md:block">
        <DataTable
          label={t('audit.tableLabel')}
          columns={columns}
          rows={error ? [] : rows}
          getRowId={(row) => row.id}
          getRowLabel={(row) => `${humanise(row.action)} ${formatDateTime(row.at)}`}
          onRowClick={setOpen}
          onRowOpen={setOpen}
          loading={page.isLoading}
          className={page.isPlaceholderData ? 'opacity-60' : undefined}
          empty={
            <EmptyState
              icon={ScrollText}
              title={t('audit.empty.title')}
              description={
                hasAuditFilters(view) ? t('audit.empty.filtered') : t('audit.empty.none')
              }
            />
          }
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-muted"
          data-testid="audit-range"
        >
          {rows.length === 0
            ? ''
            : t('audit.range', { from: pageStart + 1, to: pageStart + rows.length })}
        </p>
        <nav aria-label={t('audit.pagination')} className="flex gap-2">
          <Button
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            <ChevronLeft aria-hidden className="size-4" />
            {t('audit.previous')}
          </Button>
          <Button
            size="sm"
            disabled={!page.data?.page.has_more || !page.data.page.next_cursor}
            onClick={() => {
              const next = page.data?.page.next_cursor;
              if (next) setCursors((c) => [...c, next]);
            }}
          >
            {t('audit.next')}
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </nav>
      </div>

      <AuditEntryDrawer
        entry={open}
        onClose={() => setOpen(null)}
        onShowRecord={(entry) => {
          setOpen(null);
          update({ entityType: entry.entity_type, entityId: entry.entity_id ?? '' });
          setRecordName(entry.entity_name ?? null);
        }}
      />
    </div>
  );
}

/** The entries as stacked cards on a phone: the action and the record, then who and when; a tap opens the drawer. */
function AuditCards({
  rows,
  loading,
  dimmed,
  filtered,
  onOpen,
}: {
  rows: AuditEntry[];
  loading: boolean;
  dimmed: boolean;
  filtered: boolean;
  onOpen: (entry: AuditEntry) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const labels = useAuditLabels();
  if (loading) return <Skeleton className="h-40 w-full md:hidden" />;
  if (rows.length === 0) {
    return (
      <div className="md:hidden">
        <EmptyState
          icon={ScrollText}
          title={t('audit.empty.title')}
          description={filtered ? t('audit.empty.filtered') : t('audit.empty.none')}
        />
      </div>
    );
  }
  return (
    <ul
      aria-label={t('audit.tableLabel')}
      data-testid="audit-cards"
      className={cn(
        'flex flex-col overflow-hidden rounded-lg border border-border bg-surface md:hidden',
        dimmed && 'opacity-60',
      )}
    >
      {rows.map((row) => (
        <li key={row.id} className="border-b border-border last:border-b-0">
          <button
            type="button"
            onClick={() => onOpen(row)}
            className="flex w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2.5 text-start hover:bg-sunken"
          >
            <span className="font-semibold">{humanise(row.action)}</span>
            <span className="w-full truncate">{labels.record(row)}</span>
            <span className="text-sm text-muted">
              {labels.actor(row)} <SupportActorBadge actorType={row.actor_type} /> ·{' '}
              {formatDateTime(row.at)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
