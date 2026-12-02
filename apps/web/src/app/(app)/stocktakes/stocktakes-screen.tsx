'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ClipboardCheck, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { NewStocktakeDialog } from '@/components/stocktakes/new-stocktake-dialog';
import {
  ProgressBar,
  StocktakeStatusBadge,
  useScopeText,
} from '@/components/stocktakes/stocktake-parts';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { routes } from '@/lib/routes';
import {
  STOCKTAKE_MANAGE,
  stocktakesApi,
  type Stocktake,
  type StocktakeStatus,
} from '@/lib/stocktakes/api';

const PAGE_SIZE = 25;
type Scope = 'active' | 'completed' | 'cancelled';
const STATUSES: Record<Scope, StocktakeStatus[]> = {
  active: ['open', 'in_progress'],
  completed: ['completed'],
  cancelled: ['cancelled'],
};

/**
 * The stocktakes (M3-STK-03): the ones in progress (with their live progress), completed and
 * cancelled, each with its counts; "New stocktake" for the stocktake roles. A location-limited user
 * sees only the stocktakes of their places (the API filters them).
 */
export function StocktakesScreen() {
  const { t, formatDateTime } = useI18n();
  const { can } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const scopeText = useScopeText();
  const [scope, setScope] = useState<Scope>('active');
  const [cursors, setCursors] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const cursor = cursors[cursors.length - 1];
  const manage = can(STOCKTAKE_MANAGE);

  const list = useQuery({
    queryKey: ['stocktakes', 'list', scope, cursor ?? null],
    queryFn: () =>
      stocktakesApi.list({
        status: STATUSES[scope],
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      }),
    placeholderData: keepPreviousData,
    // the progress of the running ones moves while people count
    refetchInterval: scope === 'active' ? 15_000 : false,
  });
  const rows = list.data?.data ?? [];

  const columns: DataTableColumn<Stocktake>[] = [
    {
      id: 'name',
      header: t('stocktakes.columns.name'),
      cell: (s) => (
        <Link
          href={routes.stocktake(s.id)}
          className="font-medium text-primary-text underline-offset-2 hover:underline"
        >
          {s.name}
        </Link>
      ),
    },
    {
      id: 'scope',
      header: t('stocktakes.columns.scope'),
      cell: (s) => scopeText(s),
      maxWidth: '16rem',
    },
    {
      id: 'status',
      header: t('stocktakes.columns.status'),
      cell: (s) => <StocktakeStatusBadge status={s.status} />,
    },
    {
      id: 'progress',
      header: t('stocktakes.columns.progress'),
      cell: (s) => (
        <ProgressBar
          percent={s.progress_percent}
          label={`${t('stocktakes.view.progressBar')} ${s.name}`}
        />
      ),
    },
    {
      id: 'expected',
      header: t('stocktakes.columns.expected'),
      align: 'end',
      cell: (s) => s.counts.expected,
    },
    {
      id: 'found',
      header: t('stocktakes.columns.found'),
      align: 'end',
      cell: (s) => s.counts.found,
    },
    {
      id: 'missing',
      header: t('stocktakes.columns.missing'),
      align: 'end',
      cell: (s) => s.counts.missing,
    },
    {
      id: 'unexpected',
      header: t('stocktakes.columns.unexpected'),
      align: 'end',
      cell: (s) => s.counts.unexpected,
      hideBelow: 'wide',
    },
    {
      id: 'started',
      header: t('stocktakes.columns.started'),
      cell: (s) =>
        t('stocktakes.startedBy', {
          time: formatDateTime(s.started_at),
          name: s.started_by_name ?? '-',
        }),
      hideBelow: 'wide',
    },
  ];

  const newButton = manage ? (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <Plus aria-hidden className="size-4" />
      {t('stocktakes.new')}
    </Button>
  ) : null;

  return (
    <>
      <PageTitle title={t('stocktakes.title')} />
      <PageHeader
        title={t('stocktakes.title')}
        description={t('stocktakes.description')}
        actions={newButton}
      />
      <Tabs
        value={scope}
        onValueChange={(value) => {
          setScope(value as Scope);
          setCursors([]);
        }}
      >
        <TabsList aria-label={t('stocktakes.tabsLabel')}>
          <TabsTrigger value="active">{t('stocktakes.tabs.active')}</TabsTrigger>
          <TabsTrigger value="completed">{t('stocktakes.tabs.completed')}</TabsTrigger>
          <TabsTrigger value="cancelled">{t('stocktakes.tabs.cancelled')}</TabsTrigger>
        </TabsList>
        <TabsContent value={scope} className="flex flex-col gap-3">
          {list.error && !list.data ? (
            <Banner
              tone="danger"
              action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
            >
              {t('stocktakes.loadFailed')}
            </Banner>
          ) : null}
          <DataTable
            label={t('stocktakes.tableLabel')}
            columns={columns}
            rows={rows}
            getRowId={(s) => s.id}
            loading={list.isLoading}
            className={list.isPlaceholderData ? 'opacity-60' : undefined}
            empty={
              scope === 'active' ? (
                <EmptyState
                  icon={ClipboardCheck}
                  title={t('stocktakes.empty.title')}
                  description={t('stocktakes.empty.description')}
                  actions={newButton ?? undefined}
                />
              ) : (
                <EmptyState
                  icon={ClipboardCheck}
                  title={t('stocktakes.empty.noneTitle')}
                  description={t('stocktakes.empty.noneDescription')}
                />
              )
            }
          />
          {cursors.length > 0 || list.data?.page.has_more ? (
            <nav aria-label={t('stocktakes.pagination')} className="flex justify-end gap-2">
              <Button
                size="sm"
                disabled={cursors.length === 0}
                onClick={() => setCursors((c) => c.slice(0, -1))}
              >
                <ChevronLeft aria-hidden className="size-4" />
                {t('stocktakes.previous')}
              </Button>
              <Button
                size="sm"
                disabled={!list.data?.page.has_more || !list.data.page.next_cursor}
                onClick={() => {
                  const next = list.data?.page.next_cursor;
                  if (next) setCursors((c) => [...c, next]);
                }}
              >
                {t('stocktakes.next')}
                <ChevronRight aria-hidden className="size-4" />
              </Button>
            </nav>
          ) : null}
        </TabsContent>
      </Tabs>
      <NewStocktakeDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(created) => {
          toast({
            variant: 'success',
            title: t('stocktakes.create.started', { count: created.counts.expected }),
          });
          router.push(routes.stocktake(created.id));
        }}
      />
    </>
  );
}
