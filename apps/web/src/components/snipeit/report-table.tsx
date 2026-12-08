'use client';

import Link from 'next/link';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useI18n } from '@/i18n';
import { routes } from '@/lib/routes';
import type { SnipeItRun } from '@/lib/snipeit/api';
import {
  childImportOf,
  reasonsOf,
  reportRows,
  reportTotals,
  type ReportRow,
  type SnipeReportType,
} from '@/lib/snipeit/helpers';

export type ReportMode = 'fetch' | 'plan' | 'result';

type Row = ReportRow | { type: 'total'; counts: ReturnType<typeof totalsAsCounts> };

function totalsAsCounts(rows: ReportRow[]) {
  const totals = reportTotals(rows);
  return {
    source: totals.source,
    staged: totals.staged,
    plan: totals.plan,
    result: totals.result,
    reasons: [],
  };
}

const PHASES: Record<ReportMode, ReadonlyArray<'fetch' | 'dry_run' | 'commit'>> = {
  fetch: ['fetch'],
  plan: ['fetch', 'dry_run'],
  result: ['fetch', 'dry_run', 'commit'],
};

/** Why objects were skipped or failed, folded away under "Why (n notes)". */
function Reasons({ row, mode }: { row: ReportRow; mode: ReportMode }) {
  const { t, formatNumber } = useI18n();
  const reasons = reasonsOf(row.counts, PHASES[mode]);
  if (reasons.length === 0) return <span className="text-muted">-</span>;
  return (
    <details className="max-w-md whitespace-normal">
      <summary className="min-h-6 cursor-pointer rounded-sm leading-6 text-primary-text underline underline-offset-2">
        {t('snipeit.report.reasons', { count: reasons.length })}
      </summary>
      <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm text-text">
        {reasons.map((reason) => (
          <li key={`${reason.phase}-${reason.code}`}>
            <span className="text-muted">{t(`snipeit.report.phases.${reason.phase}`)}: </span>
            {t('snipeit.report.reasonLine', {
              n: formatNumber(reason.n),
              message: reason.message,
            })}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The reconciliation report of a run (M5-SNIPE-04): per kind of data, what Snipe-IT has, what was read,
 * and what the dry run would do (`plan`) or the import did (`result`), with the reasons folded away and a
 * link to the row-level dry run of the record kinds that go through an import.
 */
export function ReportTable({ run, mode }: { run: SnipeItRun; mode: ReportMode }) {
  const { t, formatNumber } = useI18n();
  const rows = reportRows(run);
  const all: Row[] =
    rows.length > 1 ? [...rows, { type: 'total', counts: totalsAsCounts(rows) }] : rows;
  const num = (value: number | null) =>
    value === null ? t('snipeit.report.unknown') : formatNumber(value);
  const name = (type: SnipeReportType | 'total') =>
    type === 'total' ? t('snipeit.report.total') : t(`snipeit.objects.${type}`);
  const isTotal = (row: Row): row is Extract<Row, { type: 'total' }> => row.type === 'total';

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'object',
      header: t('snipeit.report.columns.object'),
      sticky: true,
      cell: (row) =>
        isTotal(row) ? (
          <span className="font-semibold text-text">{name(row.type)}</span>
        ) : (
          <span className="font-medium text-text">{name(row.type)}</span>
        ),
    },
    {
      id: 'source',
      header: t('snipeit.report.columns.source'),
      align: 'end',
      cell: (row) => num(row.counts.source),
    },
    {
      id: 'staged',
      header: t('snipeit.report.columns.staged'),
      align: 'end',
      cell: (row) => num(row.counts.staged),
    },
    ...(mode === 'plan'
      ? (['create', 'update', 'skip', 'error'] as const).map((key): DataTableColumn<Row> => ({
          id: key,
          header: t(`snipeit.report.columns.${key}`),
          align: 'end',
          cell: (row) => (
            <span data-testid={isTotal(row) ? `snipeit-total-${key}` : undefined}>
              {num(row.counts.plan[key])}
            </span>
          ),
        }))
      : []),
    ...(mode === 'result'
      ? (
          [
            ['created', 'created'],
            ['updated', 'updated'],
            ['skipped', 'skipped'],
            ['error', 'failed'],
          ] as const
        ).map(([key, label]): DataTableColumn<Row> => ({
          id: key,
          header: t(`snipeit.report.columns.${label}`),
          align: 'end',
          cell: (row) => (
            <span data-testid={isTotal(row) ? `snipeit-total-${key}` : undefined}>
              {num(row.counts.result[key])}
            </span>
          ),
        }))
      : []),
    {
      id: 'details',
      header: t('snipeit.report.columns.details'),
      cell: (row) => {
        if (isTotal(row)) return null;
        const child = mode === 'fetch' ? null : childImportOf(run, row.type);
        return (
          <span className="flex flex-col items-start gap-1">
            <Reasons row={row} mode={mode} />
            {child ? (
              <Link
                href={routes.importJob(child)}
                aria-label={t('snipeit.report.reviewNamed', { object: name(row.type) })}
                className="inline-flex min-h-6 items-center rounded-sm text-primary-text underline underline-offset-2"
              >
                {t('snipeit.report.review')}
              </Link>
            ) : null}
          </span>
        );
      },
    },
  ];

  return (
    <DataTable
      label={
        mode === 'plan'
          ? t('snipeit.report.tableLabelPlan')
          : mode === 'result'
            ? t('snipeit.report.tableLabelResult')
            : t('snipeit.report.tableLabelFetch')
      }
      columns={columns}
      rows={all}
      getRowId={(row) => row.type}
      getRowLabel={(row) => name(row.type)}
      density="compact"
    />
  );
}
