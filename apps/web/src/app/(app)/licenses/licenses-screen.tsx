'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, KeyRound, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ExpiryBadge, SeatsBadge } from '@/components/licenses/license-parts';
import { LicenseFormDialog } from '@/components/licenses/license-form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { licensesApi, type License, type LicenseQuery } from '@/lib/licenses/api';
import { useLookups } from '@/lib/registry/queries';
import type { Page } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import { useDebounced } from '@/lib/use-debounced';

const ALL = '__all__';
const PAGE_SIZE = 50;
const EXPIRING = ['30', '60', '90'] as const;

interface Filters {
  q: string;
  expiring: string;
  expired: boolean;
  overAssigned: boolean;
  freeSeats: boolean;
  publisher: string;
  vendor: string;
}
const NO_FILTERS: Filters = {
  q: '',
  expiring: '',
  expired: false,
  overAssigned: false,
  freeSeats: false,
  publisher: '',
  vendor: '',
};

/**
 * Licences (M5-LIC-04): the organisation's software licences with server-side search, filters
 * (expiring within 30/60/90 days, expired, over-assigned, with free seats, publisher, vendor) and cursor
 * pagination. Each row shows the seats in use against the seats owned, the expiry and whether a key
 * is stored (never the key).
 */
export function LicensesScreen() {
  const { t, formatDate } = useI18n();
  const router = useRouter();
  const { can } = useAuth();
  const lookups = useLookups();
  const [creating, setCreating] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [searchText, setSearchText] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const manage = can('license:manage');

  const update = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setCursors([]);
  };
  const debounced = useDebounced(searchText, 300);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- debounced text drives the query
    setFilters((current) => (current.q === debounced ? current : { ...current, q: debounced }));
    setCursors([]);
  }, [debounced]);

  const cursor = cursors[cursors.length - 1];
  const query: LicenseQuery = {
    limit: PAGE_SIZE,
    include_total: true,
    ...(cursor ? { cursor } : {}),
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(filters.expiring ? { expiring_within_days: Number(filters.expiring) } : {}),
    ...(filters.expired ? { expired: true } : {}),
    ...(filters.overAssigned ? { over_assigned: true } : {}),
    ...(filters.freeSeats ? { has_free_seats: true } : {}),
    ...(filters.publisher ? { manufacturer_id: filters.publisher } : {}),
    ...(filters.vendor ? { vendor_id: filters.vendor } : {}),
  };
  const list = useQuery<Page<License>>({
    queryKey: ['licenses', 'list', query],
    queryFn: () => licensesApi.list(query),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => list.data?.data ?? [], [list.data]);
  const total = list.data?.page.total;
  const pageStart = cursors.length * PAGE_SIZE;
  const filtered =
    !!filters.q ||
    !!filters.expiring ||
    filters.expired ||
    filters.overAssigned ||
    filters.freeSeats ||
    !!filters.publisher ||
    !!filters.vendor;

  const columns = useMemo<DataTableColumn<License>[]>(
    () => [
      {
        id: 'product',
        header: t('licenses.columns.product'),
        sticky: true,
        cell: (row) => (
          <Link
            href={routes.licenseView(row.id)}
            onClick={(event) => event.stopPropagation()}
            className="rounded-sm text-primary-text underline underline-offset-2"
          >
            {row.name}
          </Link>
        ),
      },
      {
        id: 'publisher',
        header: t('licenses.columns.publisher'),
        cell: (row) => lookups.manufacturerById.get(row.manufacturer_id ?? '')?.name ?? '',
      },
      {
        id: 'vendor',
        header: t('licenses.columns.vendor'),
        cell: (row) => lookups.vendorById.get(row.vendor_id ?? '')?.name ?? '',
      },
      {
        id: 'seats',
        header: t('licenses.columns.seats'),
        cell: (row) => <SeatsBadge license={row} />,
      },
      {
        id: 'expiry',
        header: t('licenses.columns.expiry'),
        cell: (row) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            {row.expiration_date
              ? formatDate(`${row.expiration_date}T00:00:00Z`, { timeZone: 'UTC' })
              : t('licenses.perpetual')}
            <ExpiryBadge license={row} />
          </span>
        ),
      },
      {
        id: 'key',
        header: t('licenses.columns.key'),
        cell: (row) =>
          row.has_key ? (
            <span className="inline-flex items-center gap-1 text-sm">
              <KeyRound aria-hidden className="size-4" />
              {t('licenses.hasKey')}
            </span>
          ) : (
            <span className="text-sm text-muted">{t('licenses.noKey')}</span>
          ),
      },
    ],
    [t, formatDate, lookups],
  );

  return (
    <>
      <PageTitle title={t('licenses.title')} />
      <PageHeader
        title={t('licenses.title')}
        description={t('licenses.description')}
        actions={
          manage ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden className="size-4" />
              {t('licenses.new')}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium">
            {t('licenses.search')}
            <Input
              type="search"
              value={searchText}
              placeholder={t('licenses.searchPlaceholder')}
              onChange={(event) => setSearchText(event.target.value)}
            />
          </label>
          <label className="flex min-w-44 flex-col gap-1.5 text-sm font-medium">
            {t('licenses.filters.expiring')}
            <Select
              aria-label={t('licenses.filters.expiring')}
              value={filters.expiring || ALL}
              onValueChange={(v) => update({ expiring: v === ALL ? '' : v })}
              options={[
                { value: ALL, label: t('licenses.filters.expiringAny') },
                ...EXPIRING.map((days) => ({
                  value: days,
                  label: t('licenses.filters.expiringWithin', { days }),
                })),
              ]}
            />
          </label>
          <label className="flex min-w-44 flex-col gap-1.5 text-sm font-medium">
            {t('licenses.filters.publisher')}
            <Select
              aria-label={t('licenses.filters.publisher')}
              value={filters.publisher || ALL}
              onValueChange={(v) => update({ publisher: v === ALL ? '' : v })}
              options={[
                { value: ALL, label: t('licenses.filters.allPublishers') },
                ...lookups.manufacturers.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </label>
          <label className="flex min-w-44 flex-col gap-1.5 text-sm font-medium">
            {t('licenses.filters.vendor')}
            <Select
              aria-label={t('licenses.filters.vendor')}
              value={filters.vendor || ALL}
              onValueChange={(v) => update({ vendor: v === ALL ? '' : v })}
              options={[
                { value: ALL, label: t('licenses.filters.allVendors') },
                ...lookups.vendors.map((v) => ({ value: v.id, label: v.name })),
              ]}
            />
          </label>
          <Checkbox
            label={t('licenses.filters.expired')}
            checked={filters.expired}
            onCheckedChange={(v) => update({ expired: v === true })}
          />
          <Checkbox
            label={t('licenses.filters.overAssigned')}
            checked={filters.overAssigned}
            onCheckedChange={(v) => update({ overAssigned: v === true })}
          />
          <Checkbox
            label={t('licenses.filters.freeSeats')}
            checked={filters.freeSeats}
            onCheckedChange={(v) => update({ freeSeats: v === true })}
          />
          {filtered ? (
            <Button
              size="sm"
              variant="link"
              onClick={() => {
                setSearchText('');
                setFilters(NO_FILTERS);
                setCursors([]);
              }}
            >
              {t('licenses.filters.clear')}
            </Button>
          ) : null}
        </div>

        {list.error && !list.data ? (
          <Banner
            tone="danger"
            action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
          >
            {t('licenses.loadFailed')}
          </Banner>
        ) : null}

        <DataTable
          label={t('licenses.tableLabel')}
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          getRowLabel={(row) => row.name}
          onRowOpen={(row) => router.push(routes.licenseView(row.id))}
          onRowClick={(row) => router.push(routes.licenseView(row.id))}
          loading={list.isLoading}
          className={list.isPlaceholderData ? 'opacity-60' : undefined}
          empty={
            filtered ? (
              <EmptyState
                icon={KeyRound}
                title={t('licenses.empty.filteredTitle')}
                description={t('licenses.empty.filteredDescription')}
              />
            ) : (
              <EmptyState
                icon={KeyRound}
                title={t('licenses.empty.title')}
                description={t('licenses.empty.description')}
                actions={
                  manage ? (
                    <Button variant="primary" onClick={() => setCreating(true)}>
                      <Plus aria-hidden className="size-4" />
                      {t('licenses.new')}
                    </Button>
                  ) : undefined
                }
              />
            )
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-muted"
            data-testid="licenses-range"
          >
            {rows.length === 0
              ? ''
              : total !== undefined && total !== null
                ? t('licenses.range', { from: pageStart + 1, to: pageStart + rows.length, total })
                : t('licenses.rangeNoTotal', { from: pageStart + 1, to: pageStart + rows.length })}
          </p>
          <nav aria-label={t('licenses.pagination')} className="flex gap-2">
            <Button
              size="sm"
              disabled={cursors.length === 0}
              onClick={() => setCursors((c) => c.slice(0, -1))}
            >
              <ChevronLeft aria-hidden className="size-4" />
              {t('licenses.previous')}
            </Button>
            <Button
              size="sm"
              disabled={!list.data?.page.has_more || !list.data.page.next_cursor}
              onClick={() => {
                const next = list.data?.page.next_cursor;
                if (next) setCursors((c) => [...c, next]);
              }}
            >
              {t('licenses.next')}
              <ChevronRight aria-hidden className="size-4" />
            </Button>
          </nav>
        </div>
      </div>
      <LicenseFormDialog
        open={creating}
        onOpenChange={setCreating}
        onSaved={(id) => router.push(routes.licenseView(id))}
      />
    </>
  );
}
