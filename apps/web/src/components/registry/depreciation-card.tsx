'use client';

import { useQuery } from '@tanstack/react-query';
import { CircleCheck, TrendingDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { moneyMajor, type Money } from '@/lib/money';
import { assetsApi } from '@/lib/registry/api';

/** The query key of an asset's book value: under `['asset', id]`, so saving the asset refreshes it. */
export const depreciationKey = (id: string) => ['asset', id, 'depreciation'] as const;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/**
 * "Book value" of an asset (M5-RPT-04, ED-72): today's straight-line value from
 * `GET /v1/assets/{id}/depreciation`, with the cost, the residual value, what has been written off,
 * the period and where it comes from (the asset or its model), the months elapsed and the date it
 * is fully depreciated. Without a period it says so in one quiet line.
 */
export function DepreciationCard({ assetId }: { assetId: string }) {
  const { t, formatCurrency, formatDate } = useI18n();
  const query = useQuery({
    queryKey: depreciationKey(assetId),
    queryFn: () => assetsApi.depreciation(assetId),
    retry: false,
  });
  const money = (value: Money | null) =>
    value ? formatCurrency(moneyMajor(value), value.currency) : '-';
  const date = (value: string | null) =>
    value ? formatDate(`${value}T00:00:00Z`, { timeZone: 'UTC' }) : '-';
  const headingId = `depreciation-${assetId}`;
  const d = query.data;

  let body: ReactNode;
  if (query.isLoading) {
    body = (
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-16 w-full" />
        <span className="sr-only">{t('depreciation.card.loading')}</span>
      </div>
    );
  } else if (query.error || !d) {
    body = (
      <div className="flex flex-wrap items-center gap-3" data-testid="depreciation-error">
        <p className="text-base text-muted">{t('depreciation.card.loadFailed')}</p>
        <Button size="sm" onClick={() => void query.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    );
  } else if (d.months === null) {
    body = (
      <div data-testid="depreciation-none">
        <p className="text-base text-muted">{t('depreciation.card.noPeriod')}</p>
        <p className="text-sm text-muted">{t('depreciation.card.noPeriodHint')}</p>
      </div>
    );
  } else if (d.current_value === null) {
    body = (
      <div data-testid="depreciation-incomplete" className="flex flex-col gap-1">
        <p className="text-base">
          {t('depreciation.card.period')}: {t('depreciation.card.periodValue', { count: d.months })}{' '}
          {d.months_source === 'asset'
            ? t('depreciation.card.sourceAsset')
            : t('depreciation.card.sourceModel')}
        </p>
        <p className="text-sm text-muted">{t('depreciation.card.needsPurchase')}</p>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-sm text-muted">{t('depreciation.card.valueToday')}</span>
          <span className="text-2xl font-semibold tabular-nums" data-testid="depreciation-value">
            {money(d.current_value)}
          </span>
          {d.fully_depreciated ? (
            <Badge tone="neutral" icon={CircleCheck} data-testid="depreciation-fully">
              {t('depreciation.card.fullyDepreciated')}
            </Badge>
          ) : null}
        </div>
        <dl className="grid grid-cols-[minmax(7rem,11rem)_1fr] gap-x-3 gap-y-2 text-base">
          <Row label={t('depreciation.card.cost')}>{money(d.purchase_cost)}</Row>
          <Row label={t('depreciation.card.residual')}>{money(d.residual_value)}</Row>
          <Row label={t('depreciation.card.depreciated')}>{money(d.depreciated)}</Row>
          <Row label={t('depreciation.card.period')}>
            {t('depreciation.card.periodValue', { count: d.months })}{' '}
            <span className="text-muted">
              {d.months_source === 'asset'
                ? t('depreciation.card.sourceAsset')
                : t('depreciation.card.sourceModel')}
            </span>
          </Row>
          <Row label={t('depreciation.card.elapsed')}>
            {t('depreciation.card.elapsedValue', {
              elapsed: Math.min(d.elapsed_months ?? 0, d.months),
              months: d.months,
            })}
          </Row>
          <Row label={t('depreciation.card.fullyOn')}>{date(d.fully_depreciated_on)}</Row>
          {d.depreciated_this_financial_year && d.financial_year_start ? (
            <Row label={t('depreciation.card.thisYear')}>
              <span data-testid="depreciation-this-year">
                {money(d.depreciated_this_financial_year)}{' '}
                <span className="text-muted">
                  {t('depreciation.card.thisYearSince', { date: date(d.financial_year_start) })}
                </span>
              </span>
            </Row>
          ) : null}
        </dl>
        <p className="text-sm text-muted">{t('depreciation.card.straightLine')}</p>
      </div>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      data-testid="depreciation-card"
      className="flex max-w-3xl flex-col gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold text-text">
        <TrendingDown aria-hidden className="size-4" />
        {t('depreciation.card.heading')}
      </h2>
      {body}
    </section>
  );
}
