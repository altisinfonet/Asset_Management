'use client';

import { Search } from 'lucide-react';
import { CountrySelect } from '@/components/country-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import {
  isFiltered,
  OWNER_FILTERS,
  PAYMENT_FILTERS,
  PLAN_FILTERS,
  SETUP_FILTERS,
  STATUS_FILTERS,
  SUPPORT_FILTERS,
  USAGE_FILTERS,
  type OrganisationFilters,
} from './organisation-filters';

/** The "any" value of a filter (Radix Select has no empty value). */
const ANY = 'any';

type SelectFilter = 'status' | 'plan' | 'payment' | 'owner' | 'setup' | 'support' | 'usage';

/**
 * The Organisations filter bar (0.6.7, founder 2026-12-11): the search (name, slug or owner email),
 * one select per filter, the creation dates, "Clear filters" while anything narrows the list, and the
 * number of organisations found. The screen keeps the values in the address.
 */
export function OrganisationFilterBar({
  filters,
  search,
  onSearchChange,
  onChange,
  onClear,
  total,
}: {
  filters: OrganisationFilters;
  /** What is typed in the search box (the list follows it after a pause). */
  search: string;
  onSearchChange: (text: string) => void;
  onChange: (patch: Partial<OrganisationFilters>) => void;
  onClear: () => void;
  /** Organisations matching (null while loading or unknown). */
  total: number | null;
}) {
  const { t, formatNumber } = useI18n();
  const f = 'operator.organisations.filters';

  const select = (
    key: SelectFilter,
    label: string,
    any: string,
    options: Array<{ value: string; label: string }>,
    wide = false,
  ) => (
    <label
      className={cn('flex flex-col gap-1.5 text-sm font-medium', wide ? 'sm:w-40' : 'sm:w-36')}
    >
      {label}
      <Select
        aria-label={label}
        value={filters[key] || ANY}
        onValueChange={(v) =>
          onChange({ [key]: v === ANY ? '' : v } as Partial<OrganisationFilters>)
        }
        options={[{ value: ANY, label: any }, ...options]}
      />
    </label>
  );

  return (
    <div
      role="group"
      aria-label={t(`${f}.label`)}
      className="mb-4 flex flex-col gap-3"
      data-testid="organisation-filters"
    >
      <div role="search" className="max-w-sm">
        <label className="relative flex items-center">
          <span className="sr-only">{t('operator.organisations.search')}</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute start-2.5 size-4 text-muted"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={t('operator.organisations.searchPlaceholder')}
            maxLength={200}
            className="ps-8"
          />
        </label>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap sm:gap-x-2">
        {select(
          'status',
          t(`${f}.status`),
          t(`${f}.anyStatus`),
          STATUS_FILTERS.map((s) => ({ value: s, label: t(`operator.organisations.status.${s}`) })),
        )}
        {select(
          'plan',
          t(`${f}.plan`),
          t(`${f}.anyPlan`),
          PLAN_FILTERS.map((p) => ({
            value: p,
            label: p === 'lapsed' ? t(`${f}.lapsed`) : t(`operatorPlan.plans.${p}`),
          })),
        )}
        {select(
          'payment',
          t(`${f}.payment`),
          t(`${f}.anyPayment`),
          PAYMENT_FILTERS.map((p) => ({ value: p, label: t(`${f}.paymentValues.${p}`) })),
          true,
        )}
        {select(
          'owner',
          t(`${f}.owner`),
          t(`${f}.anyOwner`),
          OWNER_FILTERS.map((o) => ({ value: o, label: t(`${f}.ownerValues.${o}`) })),
        )}
        {select(
          'setup',
          t(`${f}.setup`),
          t(`${f}.anySetup`),
          SETUP_FILTERS.map((s) => ({ value: s, label: t(`${f}.setupValues.${s}`) })),
        )}
        {select(
          'support',
          t(`${f}.support`),
          t(`${f}.anySupport`),
          SUPPORT_FILTERS.map((s) => ({ value: s, label: t(`${f}.supportValues.${s}`) })),
        )}
        {/* M6-TOPS-03 (ED-96): errors, 429 or no requests in the last 24 hours */}
        {select(
          'usage',
          t('operatorUsage.filter.label'),
          t('operatorUsage.filter.any'),
          USAGE_FILTERS.map((u) => ({ value: u, label: t(`operatorUsage.filter.values.${u}`) })),
          true,
        )}
        {/* [ORG-INTL] ED-86: the organisation's country and who pays */}
        <div className="col-span-2 flex flex-col gap-1.5 text-sm font-medium sm:col-span-1 sm:w-48">
          <span id="org-filter-country">{t('orgIntl.operator.filters.country')}</span>
          <CountrySelect
            aria-label={t('orgIntl.operator.filters.country')}
            value={filters.country}
            placeholder={t('orgIntl.operator.filters.anyCountry')}
            clearLabel={t('orgIntl.operator.filters.anyCountry')}
            onChange={(country) => onChange({ country })}
            className="w-full"
            data-testid="filter-country"
          />
        </div>
        <div className="col-span-2 flex flex-col gap-1.5 text-sm font-medium sm:col-span-1 sm:w-48">
          <span>{t('orgIntl.operator.filters.paying')}</span>
          <CountrySelect
            aria-label={t('orgIntl.operator.filters.paying')}
            value={filters.paying}
            placeholder={t('orgIntl.operator.filters.anyPaying')}
            clearLabel={t('orgIntl.operator.filters.anyPaying')}
            extra={[{ value: 'none', label: t('orgIntl.operator.filters.payingNone') }]}
            onChange={(paying) => onChange({ paying })}
            className="w-full"
            data-testid="filter-paying"
          />
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t(`${f}.from`)}
          <Input
            type="date"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(event) => onChange({ from: event.target.value })}
            className="sm:w-36"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t(`${f}.to`)}
          <Input
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(event) => onChange({ to: event.target.value })}
            className="sm:w-36"
          />
        </label>
      </div>
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <p role="status" className="text-sm text-muted" data-testid="organisation-count">
          {total === null
            ? null
            : t('operator.organisations.count', { count: total, n: formatNumber(total) })}
        </p>
        {isFiltered(filters) ? (
          <Button size="sm" variant="link" onClick={onClear}>
            {t(`${f}.clear`)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
