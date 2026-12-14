'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Columns3, FileChartColumn } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ReportFilters } from '@/components/reports/report-filters';
import { ExportButton } from '@/components/exports/export-button';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn, type SortState } from '@/components/ui/data-table';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { moneyMajor, type Money } from '@/lib/money';
import {
  reportsApi,
  type ReportColumn,
  type ReportCurrencyTotal,
  type ReportDefinition,
  type ReportKey,
  type ReportRow,
  type ReportValue,
} from '@/lib/reports/api';
import {
  currentSort,
  knownFilters,
  paramsFromView,
  rowTarget,
  shownColumns,
  sortParam,
  toggleColumn,
  viewFromParams,
  type ReportViewState,
} from '@/lib/reports/view';
import { routes } from '@/lib/routes';

const PAGE_SIZE = 50;

const isMoney = (value: unknown): value is Money =>
  typeof value === 'object' && value !== null && 'amount_minor' in value && 'currency' in value;

/**
 * Formats one report value by its column type (money in its own currency, dates as calendar days, never shifted); a column that holds a
 * code (`checkout`, `person`, `3_to_5`) shows the words the API gives for it in `labels`.
 */
export function useReportFormat() {
  const { t, formatCurrency, formatNumber, formatDate, formatDateTime } = useI18n();
  return (
    column: Pick<ReportColumn, 'type'> & { labels?: ReportColumn['labels'] },
    value: ReportValue | undefined,
  ): string => {
    if (value === null || value === undefined || value === '') return '';
    if (isMoney(value)) return formatCurrency(moneyMajor(value), value.currency);
    switch (column.type) {
      case 'boolean':
        return value ? t('reports.yes') : t('reports.no');
      case 'integer':
      case 'number':
        return typeof value === 'number' ? formatNumber(value) : String(value);
      case 'date':
        return typeof value === 'string'
          ? formatDate(`${value.slice(0, 10)}T00:00:00Z`, { timeZone: 'UTC' })
          : String(value);
      case 'datetime':
        return typeof value === 'string' ? formatDateTime(value) : String(value);
      default:
        return column.labels?.[String(value)] ?? String(value);
    }
  };
}

function rowHref(report: string, row: ReportRow): string | null {
  if (!row.ref_id) return null;
  switch (rowTarget(report)) {
    case 'asset':
      return routes.assetView(row.ref_id);
    case 'license':
      return routes.licenseView(row.ref_id);
    case 'location':
      return routes.locations(row.ref_id);
    case 'stocktake':
      return routes.stocktake(row.ref_id);
    default:
      return null;
  }
}

/**
 * Reports (M5-RPT-01..02, ED-72): the standard reports the signed-in user may run (`GET /v1/reports`),
 * one at a time. Its filters come from the report's definition, the column chooser shows or hides
 * columns (the defaults first), a sortable heading sorts the report on the server, pages follow the
 * cursor, and the per-currency totals of the whole report sit under the table (amounts in different
 * currencies are never added). Export CSV / XLSX runs the same report, filters and shown columns as a
 * background export. The report, its filters, sort and columns are kept in the address.
 */
export function ReportsScreen() {
  const { t, formatDateTime } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [state, setState] = useState<ReportViewState>(() => viewFromParams(params));
  const [cursors, setCursors] = useState<string[]>([]);

  const catalogue = useQuery({
    queryKey: ['reports', 'catalogue'],
    queryFn: () => reportsApi.catalogue(),
    staleTime: 5 * 60_000,
  });
  const reports = useMemo(() => catalogue.data ?? [], [catalogue.data]);
  const def: ReportDefinition | undefined =
    reports.find((r) => r.key === state.report) ?? reports[0];
  const key = def?.key;
  const filters = useMemo(
    () => (def ? knownFilters(def, state.filters) : {}),
    [def, state.filters],
  );
  const columns = useMemo(
    () => (def ? shownColumns(def, state.columns) : []),
    [def, state.columns],
  );
  const sortable = new Set(def?.columns.filter((c) => c.sortable).map((c) => c.key));
  const sort =
    state.sort && sortable.has(state.sort.replace(/^-/, '').split(',')[0]!) ? state.sort : '';

  // the address follows the page (replace: Back leaves the page as it was)
  const address = paramsFromView({
    ...state,
    report: key ?? state.report,
    filters,
    sort,
  }).toString();
  useEffect(() => {
    if (!key) return;
    if (new URLSearchParams(window.location.search).toString() === address) return;
    router.replace(`${routes.reportsRun}?${address}`, { scroll: false });
  }, [address, key, router]);

  const update = (patch: Partial<ReportViewState>) => {
    setState((current) => ({ ...current, ...patch }));
    setCursors([]);
  };

  const base = { filters, sort, limit: PAGE_SIZE, includeTotal: true };
  const cursor = cursors[cursors.length - 1];
  const page = useQuery({
    queryKey: ['reports', 'run', key, base, cursor ?? null],
    queryFn: () => reportsApi.run(key!, { ...base, cursor }),
    enabled: !!key,
    placeholderData: keepPreviousData,
    retry: false,
  });
  // the totals belong to the whole report and come with the first page only: it stays cached
  const first = useQuery({
    queryKey: ['reports', 'run', key, base, null],
    queryFn: () => reportsApi.run(key!, base),
    enabled: !!key && cursors.length > 0,
    retry: false,
  });
  const totals = (cursors.length === 0 ? page.data?.totals : first.data?.totals) ?? null;
  const rows = page.data && page.data.report === key ? page.data.data : [];
  const total = page.data?.page.total;
  const pageStart = cursors.length * PAGE_SIZE;
  const format = useReportFormat();
  const filtered = Object.keys(filters).length > 0;
  const error = page.error ? getApi().toUiError(page.error) : null;

  const tableColumns = useMemo<DataTableColumn<ReportRow>[]>(
    () =>
      columns.map((column, index) => ({
        id: column.key,
        header: column.label,
        sortable: column.sortable,
        sticky: index === 0,
        align:
          column.type === 'money' || column.type === 'integer' || column.type === 'number'
            ? 'end'
            : 'start',
        mono: column.key === 'asset_tag',
        maxWidth: column.type === 'text' ? '18rem' : undefined,
        cell: (row) => {
          const text = format(column, row.values[column.key]);
          const href = index === 0 && key ? rowHref(key, row) : null;
          return href && text ? (
            <Link
              href={href}
              onClick={(event) => event.stopPropagation()}
              className="rounded-sm text-primary-text underline underline-offset-2"
            >
              {text}
            </Link>
          ) : (
            text
          );
        },
      })),
    [columns, format, key],
  );
  const shownSort = def ? currentSort(def, sort) : null;
  const tableSort: SortState | null = shownSort
    ? { columnId: shownSort.key, direction: shownSort.direction }
    : null;

  if (catalogue.isLoading) {
    return (
      <>
        <PageTitle title={t('reports.title')} />
        <PageHeader title={t('reports.title')} description={t('reports.description')} />
        <Skeleton className="h-40 w-full" />
      </>
    );
  }

  return (
    <>
      <PageTitle title={def ? `${def.name} - ${t('reports.title')}` : t('reports.title')} />
      <PageHeader
        title={t('reports.title')}
        description={t('reports.description')}
        actions={
          def ? (
            <>
              <ExportButton
                resource="report"
                format="csv"
                query={{ report: def.key, ...filters }}
                columns={columns.map((c) => c.key)}
              />
              <ExportButton
                resource="report"
                format="xlsx"
                query={{ report: def.key, ...filters }}
                columns={columns.map((c) => c.key)}
              />
            </>
          ) : null
        }
      />

      {catalogue.error ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void catalogue.refetch()}>{t('common.retry')}</Button>}
        >
          {t('reports.loadFailed')}
        </Banner>
      ) : !def ? (
        <EmptyState icon={FileChartColumn} title={t('reports.noReports')} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor="report-picker">
              {t('reports.picker')}
            </label>
            <div className="max-w-md">
              <Select
                id="report-picker"
                value={def.key}
                onValueChange={(next) =>
                  // another report starts with its own filters, sort and columns
                  update({ report: next as ReportKey, filters: {}, sort: '', columns: null })
                }
                options={reports.map((r) => ({ value: r.key, label: r.name }))}
              />
            </div>
            <p className="text-base text-muted" data-testid="report-description">
              {def.description}
            </p>
          </div>

          <section
            aria-label={t('reports.filters.heading')}
            className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
          >
            <ReportFilters
              filters={def.filters}
              values={filters}
              onChange={(name, value) => update({ filters: { ...filters, [name]: value } })}
            />
            <div className="flex flex-wrap items-center gap-2">
              <ColumnChooser
                def={def}
                chosen={state.columns}
                onChange={(next) => setState((s) => ({ ...s, columns: next }))}
              />
              {filtered ? (
                <Button size="sm" variant="link" onClick={() => update({ filters: {} })}>
                  {t('reports.filters.clear')}
                </Button>
              ) : null}
              <span className="ml-auto text-sm text-muted" data-testid="report-as-of">
                {page.data ? t('reports.asOf', { time: formatDateTime(page.data.as_of) }) : null}
              </span>
            </div>
          </section>

          {error ? (
            <Banner
              tone="danger"
              title={t('reports.runFailed')}
              action={<Button onClick={() => void page.refetch()}>{t('common.retry')}</Button>}
            >
              {uiErrorText(t, error)}
            </Banner>
          ) : null}

          <DataTable
            label={t('reports.tableLabel', { report: def.name })}
            columns={tableColumns}
            rows={error ? [] : rows}
            getRowId={(row) => row.id}
            sort={tableSort}
            onSortChange={(next) =>
              update({
                sort: sortParam(next ? { key: next.columnId, direction: next.direction } : null),
              })
            }
            loading={page.isLoading}
            className={page.isPlaceholderData ? 'opacity-60' : undefined}
            empty={
              <EmptyState
                icon={FileChartColumn}
                title={t('reports.empty.title')}
                description={t('reports.empty.description')}
              />
            }
          />

          {def.has_totals && totals && totals.length > 0 ? (
            <Totals def={def} totals={totals} columns={columns} />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role="status"
              aria-live="polite"
              className="text-sm text-muted"
              data-testid="report-range"
            >
              {rows.length === 0
                ? ''
                : total !== undefined && total !== null
                  ? t('reports.range', {
                      from: pageStart + 1,
                      to: pageStart + rows.length,
                      total,
                    })
                  : t('reports.rangeNoTotal', { from: pageStart + 1, to: pageStart + rows.length })}
            </p>
            <nav aria-label={t('reports.pagination')} className="flex gap-2">
              <Button
                size="sm"
                disabled={cursors.length === 0}
                onClick={() => setCursors((c) => c.slice(0, -1))}
              >
                <ChevronLeft aria-hidden className="size-4" />
                {t('reports.previous')}
              </Button>
              <Button
                size="sm"
                disabled={!page.data?.page.has_more || !page.data.page.next_cursor}
                onClick={() => {
                  const next = page.data?.page.next_cursor;
                  if (next) setCursors((c) => [...c, next]);
                }}
              >
                {t('reports.next')}
                <ChevronRight aria-hidden className="size-4" />
              </Button>
            </nav>
          </div>
        </div>
      )}
    </>
  );
}

/** "Columns": a checkbox per column of the report (the shown ones ticked) and back to the defaults. */
function ColumnChooser({
  def,
  chosen,
  onChange,
}: {
  def: ReportDefinition;
  chosen: string[] | null;
  onChange: (next: string[] | null) => void;
}) {
  const { t } = useI18n();
  const shown = new Set(shownColumns(def, chosen).map((c) => c.key));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Columns3 aria-hidden className="size-4" />
          {t('reports.columns.button')}
          <span className="text-muted">
            {t('reports.columns.shown', { shown: shown.size, total: def.columns.length })}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 overflow-y-auto">
        <DropdownMenuLabel>{t('reports.columns.menuLabel')}</DropdownMenuLabel>
        {def.columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.key}
            checked={shown.has(column.key)}
            // the last shown column cannot be hidden
            disabled={shown.has(column.key) && shown.size === 1}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) => onChange(toggleColumn(def, chosen, column.key, on === true))}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={chosen === null} onSelect={() => onChange(null)}>
          {t('reports.columns.reset')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The totals of the whole report, one row per currency (the repairs footer's rule: each currency is
 * counted separately, never added up), in the columns the report totals.
 */
function Totals({
  def,
  totals,
  columns,
}: {
  def: ReportDefinition;
  totals: ReportCurrencyTotal[];
  columns: ReportColumn[];
}) {
  const { t } = useI18n();
  const format = useReportFormat();
  const keys = [...new Set(totals.flatMap((entry) => Object.keys(entry.values)))];
  const byKey = new Map(def.columns.map((c) => [c.key, c]));
  // the totalled columns in the order shown, then any that are hidden
  const shown = new Set(columns.map((c) => c.key));
  const ordered = [
    ...columns.map((c) => c.key).filter((k) => keys.includes(k)),
    ...keys.filter((k) => !shown.has(k)),
  ];
  const currencies = totals.filter((entry) => entry.currency !== null).length;
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border bg-surface"
      data-testid="report-totals"
    >
      <table className="w-full text-base">
        <caption className="px-3 py-2 text-left text-sm font-medium text-muted">
          {currencies > 1 ? t('reports.totals.mixed') : t('reports.totals.oneCurrency')}
        </caption>
        <thead>
          <tr className="border-b border-border bg-sunken text-left text-sm text-muted">
            <th scope="col" className="px-3 py-2 font-semibold">
              {t('reports.totals.heading')}
            </th>
            {ordered.map((k) => (
              <th key={k} scope="col" className="px-3 py-2 text-right font-semibold">
                {byKey.get(k)?.label ?? k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {totals.map((entry) => (
            <tr
              key={entry.currency ?? 'none'}
              className="border-b border-border last:border-b-0"
              data-testid="report-total-row"
            >
              <th scope="row" className="px-3 py-2 text-left font-medium">
                {entry.currency ?? t('reports.totals.noCurrency')}
              </th>
              {ordered.map((k) => {
                const value = entry.values[k];
                const column = byKey.get(k) ?? { type: 'number' as const };
                return (
                  <td key={k} className="px-3 py-2 text-right tabular-nums">
                    {value === undefined ? '' : format(column, value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
