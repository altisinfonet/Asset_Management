'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Cpu, PackagePlus, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { useLookups } from '@/lib/registry/queries';
import { routes } from '@/lib/routes';
import {
  COUNT_KEYS,
  countLinks,
  modelStockApi,
  type ModelStock,
  type ModelStockCounts,
} from '@/lib/stock/model-stock';
import { useDebounced } from '@/lib/use-debounced';

const ALL = '__all__';
const PAGE_SIZE = 50;

interface Filters {
  q: string;
  category_id: string;
  manufacturer_id: string;
  low: boolean;
}
const NO_FILTERS: Filters = { q: '', category_id: '', manufacturer_id: '', low: false };

/** "Low stock" with an icon: the words carry the meaning, the colour only repeats it. */
export function ModelLowBadge() {
  const { t } = useI18n();
  return (
    <Badge tone="warning" icon={TriangleAlert} data-testid="model-low-badge">
      {t('modelStock.lowBadge')}
    </Badge>
  );
}

/**
 * A count of a model's units that opens the asset list with the same filter (ED-42): `model_id`
 * plus the state type, or `archived=only` for the archived ones.
 */
export function CountLink({
  model,
  count,
  className,
}: {
  model: Pick<ModelStock, 'model_id' | 'name' | 'counts'>;
  count: keyof ModelStockCounts;
  className?: string;
}) {
  const { t } = useI18n();
  const value = model.counts[count];
  return (
    <Link
      href={countLinks(model.model_id)[count]}
      onClick={(event) => event.stopPropagation()}
      aria-label={t(`modelStock.countLink.${count}`, { count: value, name: model.name })}
      data-testid={`count-${count}`}
      className={
        className ?? 'rounded-sm text-primary-text tabular-nums underline underline-offset-2'
      }
    >
      {value}
    </Link>
  );
}

/**
 * The Models tab of Stock (M2-REG-04): every live model with its units by state, each number a link
 * to the asset list with that filter, the minimum and a "Low stock" badge, a "Low stock only"
 * filter, search, and "Receive units" for users who add assets.
 */
export function ModelStockList() {
  const { t } = useI18n();
  const router = useRouter();
  const { can } = useAuth();
  const lookups = useLookups();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [searchText, setSearchText] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const canReceive = can('asset:create');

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
  const query = {
    limit: PAGE_SIZE,
    include_total: true,
    ...(cursor ? { cursor } : {}),
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(filters.category_id ? { category_id: filters.category_id } : {}),
    ...(filters.manufacturer_id ? { manufacturer_id: filters.manufacturer_id } : {}),
    ...(filters.low ? { low_stock: true } : {}),
  };
  const list = useQuery({
    queryKey: ['model-stock', 'list', query],
    queryFn: () => modelStockApi.list(query),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => list.data?.data ?? [], [list.data]);
  const total = list.data?.page.total;
  const pageStart = cursors.length * PAGE_SIZE;
  const filtered = !!(filters.q || filters.category_id || filters.manufacturer_id || filters.low);

  const columns = useMemo<DataTableColumn<ModelStock>[]>(() => {
    const counts: DataTableColumn<ModelStock>[] = COUNT_KEYS.map((key) => ({
      id: key,
      header: t(`modelStock.columns.${key}`),
      align: 'end',
      cell: (row) => <CountLink model={row} count={key} />,
    }));
    return [
      {
        id: 'model',
        header: t('modelStock.columns.model'),
        sticky: true,
        cell: (row) => (
          <span className="flex flex-col">
            <span className="inline-flex flex-wrap items-center gap-2">
              <Link
                href={routes.stockModel(row.model_id)}
                onClick={(event) => event.stopPropagation()}
                className="rounded-sm text-primary-text underline underline-offset-2"
              >
                {row.name}
              </Link>
              {row.low_stock ? <ModelLowBadge /> : null}
            </span>
            {row.model_number ? (
              <span className="font-tag text-sm text-muted">{row.model_number}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'category',
        header: t('modelStock.columns.category'),
        hideBelow: 'wide',
        cell: (row) => row.category.name,
      },
      {
        id: 'manufacturer',
        header: t('modelStock.columns.manufacturer'),
        hideBelow: 'wide',
        cell: (row) => row.manufacturer?.name ?? '',
      },
      ...counts,
      {
        id: 'minimum',
        header: t('modelStock.columns.minimum'),
        align: 'end',
        cell: (row) =>
          row.min_in_stock === null ? (
            <span className="text-muted">{t('modelStock.noMinimum')}</span>
          ) : (
            row.min_in_stock
          ),
      },
      ...(canReceive
        ? [
            {
              id: 'actions',
              header: t('modelStock.columns.actions'),
              srOnlyHeader: true,
              align: 'end',
              cell: (row) => (
                <Button asChild size="sm">
                  <Link
                    href={routes.stockReceive(row.model_id)}
                    onClick={(event) => event.stopPropagation()}
                    aria-label={t('modelStock.receiveNamed', { name: row.name })}
                  >
                    <PackagePlus aria-hidden className="size-4" />
                    {t('modelStock.receive')}
                  </Link>
                </Button>
              ),
            } satisfies DataTableColumn<ModelStock>,
          ]
        : []),
    ];
  }, [t, canReceive]);

  const categories = lookups.categories.filter((c) => c.kind === 'asset' && !c.archived_at);
  const manufacturers = lookups.manufacturers.filter((m) => !m.archived_at);
  const loadFailed = list.error && !list.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium">
          {t('stock.search')}
          <Input
            type="search"
            value={searchText}
            placeholder={t('modelStock.searchPlaceholder')}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </label>
        <label className="flex min-w-44 flex-col gap-1.5 text-sm font-medium">
          {t('modelStock.filters.category')}
          <Select
            aria-label={t('modelStock.filters.category')}
            value={filters.category_id || ALL}
            onValueChange={(v) => update({ category_id: v === ALL ? '' : v })}
            options={[
              { value: ALL, label: t('modelStock.filters.allCategories') },
              ...categories.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </label>
        <label className="flex min-w-44 flex-col gap-1.5 text-sm font-medium">
          {t('modelStock.filters.manufacturer')}
          <Select
            aria-label={t('modelStock.filters.manufacturer')}
            value={filters.manufacturer_id || ALL}
            onValueChange={(v) => update({ manufacturer_id: v === ALL ? '' : v })}
            options={[
              { value: ALL, label: t('modelStock.filters.allManufacturers') },
              ...manufacturers.map((m) => ({ value: m.id, label: m.name })),
            ]}
          />
        </label>
        <Checkbox
          label={t('modelStock.filters.lowOnly')}
          checked={filters.low}
          onCheckedChange={(v) => update({ low: v === true })}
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
            {t('modelStock.filters.clear')}
          </Button>
        ) : null}
      </div>

      {loadFailed ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        >
          {t('modelStock.loadFailed')}
        </Banner>
      ) : null}

      <DataTable
        label={t('modelStock.tableLabel')}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.model_id}
        getRowLabel={(row) => row.name}
        onRowOpen={(row) => router.push(routes.stockModel(row.model_id))}
        onRowClick={(row) => router.push(routes.stockModel(row.model_id))}
        loading={list.isLoading}
        className={list.isPlaceholderData ? 'opacity-60' : undefined}
        empty={
          filtered ? (
            <EmptyState
              icon={Cpu}
              title={t('modelStock.noneMatch.title')}
              description={t('modelStock.noneMatch.description')}
            />
          ) : (
            <EmptyState
              icon={Cpu}
              title={t('modelStock.empty.title')}
              description={t('modelStock.empty.description')}
            />
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-muted"
          data-testid="model-stock-range"
        >
          {rows.length === 0
            ? ''
            : total !== undefined && total !== null
              ? t('modelStock.range', { from: pageStart + 1, to: pageStart + rows.length, total })
              : t('modelStock.rangeNoTotal', { from: pageStart + 1, to: pageStart + rows.length })}
        </p>
        <nav aria-label={t('modelStock.pagination')} className="flex gap-2">
          <Button
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            <ChevronLeft aria-hidden className="size-4" />
            {t('modelStock.previous')}
          </Button>
          <Button
            size="sm"
            disabled={!list.data?.page.has_more || !list.data.page.next_cursor}
            onClick={() => {
              const next = list.data?.page.next_cursor;
              if (next) setCursors((c) => [...c, next]);
            }}
          >
            {t('modelStock.next')}
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </nav>
      </div>
    </div>
  );
}
