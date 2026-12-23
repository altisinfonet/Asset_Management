'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ClipboardCheck, Flag, Undo2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExportButton } from '@/components/exports/export-button';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { FinishDialog } from '@/components/stocktakes/finish-dialog';
import { StocktakeScan } from '@/components/stocktakes/stocktake-scan';
import {
  ItemBadges,
  ItemDetail,
  ProgressBar,
  ResultBadge,
  StocktakeStatusBadge,
  useScopeText,
} from '@/components/stocktakes/stocktake-parts';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { BulkActionBar, DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { routes } from '@/lib/routes';
import { useDebounced } from '@/lib/use-debounced';
import {
  ASSET_CHECKIN,
  ASSET_UPDATE,
  STOCKTAKE_MANAGE,
  stocktakesApi,
  type MarkResult,
  type Resolution,
  type Stocktake,
  type StocktakeCounts,
  type StocktakeItem,
} from '@/lib/stocktakes/api';
import {
  actionChoices,
  applyBulk,
  defaultAction,
  isItemTab,
  isLive,
  isVariance,
  ITEM_TABS,
  keepRow,
  parsePlan,
  permissionNote,
  pollInterval,
  serializePlan,
  tabCount,
  tabQuery,
  type ItemTab,
} from '@/lib/stocktakes/helpers';

const PAGE_SIZE = 100;
const DEFAULT_CHOICE = '__default__';
const NOT_ALLOWED = '__not_allowed__';
const PLAN_KEY = (id: string) => `at-stocktake-plan:${id}`;
/** The defaults the table shows next to "Default": completing starts from Ignore. */
const SHOWN_DEFAULTS = { missing: 'ignore', unexpected: 'ignore' } as const;

const progressOf = (c: StocktakeCounts) =>
  c.expected === 0 ? 100 : Math.floor(((c.found + c.missing) * 100) / c.expected);

/** The choices made on the page survive a reload of an open stocktake (session storage). */
function usePlan(id: string | null) {
  const [plan, setPlanState] = useState<Map<string, Resolution>>(new Map());
  useEffect(() => {
    if (!id) return;
    let saved: string | null = null;
    try {
      saved = window.sessionStorage.getItem(PLAN_KEY(id));
    } catch {
      // storage unavailable
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once per stocktake
    setPlanState(parsePlan(saved));
  }, [id]);
  const setPlan = useCallback(
    (next: Map<string, Resolution>) => {
      setPlanState(next);
      if (!id) return;
      try {
        if (next.size === 0) window.sessionStorage.removeItem(PLAN_KEY(id));
        else window.sessionStorage.setItem(PLAN_KEY(id), serializePlan(next));
      } catch {
        // storage unavailable: the choices live as long as the page
      }
    },
    [id],
  );
  return [plan, setPlan] as const;
}

/**
 * One stocktake (WEB-18, M3-STK-03): the header with its scope, status, live progress and counts
 * (each count is a filter tab of the items, "Checked out, found here" and "Flagged" among them); the
 * scan field; the items with Found / Missing / Undo for the expected ones, Flag / Unflag for any,
 * the holder of a checked-out asset found here (ED-54), and a "when finishing" choice (Mark lost,
 * Move here, Check in here, Ignore, as the item allows: never Move for a checked-out asset or one
 * registered here) for what needs attention, one by one or for the selected rows; "Finish stocktake..." and "Cancel stocktake"; the
 * CSV export of the variance. While it is open the page reads the counts again every 5 s (not while
 * the tab is hidden); once closed it shows what each resolution did.
 */
export function StocktakeView() {
  const { t, formatDateTime } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const client = useQueryClient();
  const { can } = useAuth();
  const { toast } = useToast();
  const scopeText = useScopeText();
  const id = params.get('id');
  const tabParam = params.get('tab');
  const tab: ItemTab = isItemTab(tabParam) ? tabParam : 'expected';
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [plan, setPlan] = usePlan(id);
  const [finishing, setFinishing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelNote, setCancelNote] = useState('');
  const [busyItem, setBusyItem] = useState<string | null>(null);

  const manage = can(STOCKTAKE_MANAGE);
  const canUpdateAssets = can(ASSET_UPDATE);
  const canCheckIn = can(ASSET_CHECKIN);
  const perms = useMemo(
    () => ({ update: canUpdateAssets, checkin: canCheckIn }),
    [canUpdateAssets, canCheckIn],
  );

  const stocktakeKey = useMemo(() => ['stocktakes', 'one', id] as const, [id]);
  const stocktake = useQuery({
    queryKey: stocktakeKey,
    queryFn: () => stocktakesApi.get(id!),
    enabled: !!id,
    refetchInterval: (query) => pollInterval(query.state.data, true),
  });
  const s = stocktake.data;
  const live = isLive(s?.status);

  const variance = useQuery({
    queryKey: ['stocktakes', 'variance', id],
    queryFn: () => stocktakesApi.variance(id!),
    enabled: !!id && s?.status === 'completed',
  });

  const items = useInfiniteQuery({
    queryKey: ['stocktakes', 'items', id, tab, q],
    queryFn: ({ pageParam }) =>
      stocktakesApi.items(id!, {
        ...tabQuery(tab),
        ...(q ? { q } : {}),
        limit: PAGE_SIZE,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: '' as string,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    enabled: !!id,
    refetchInterval: live ? pollInterval(s, true) : false,
  });
  const rows = useMemo(
    () => (items.data?.pages ?? []).flatMap((p) => p.data).filter((item) => keepRow(tab, item)),
    [items.data, tab],
  );
  const selectedRows = rows.filter((row) => selected.has(row.id));

  // a new filter starts a new selection
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the rows changed under it
    setSelected(new Set());
  }, [tab, q]);

  const refreshItems = useCallback(
    () => client.invalidateQueries({ queryKey: ['stocktakes', 'items', id] }),
    [client, id],
  );
  const applyCounts = useCallback(
    (counts: StocktakeCounts) => {
      client.setQueryData<Stocktake>(stocktakeKey, (current) =>
        current
          ? {
              ...current,
              status: current.status === 'open' ? 'in_progress' : current.status,
              counts,
              progress_percent: progressOf(counts),
            }
          : current,
      );
    },
    [client, stocktakeKey],
  );

  const setTab = (next: string) => {
    if (id) router.replace(routes.stocktake(id, next === 'expected' ? undefined : next));
  };

  const mark = async (item: StocktakeItem, result: MarkResult) => {
    if (!id) return;
    setBusyItem(item.id);
    try {
      const answer = await stocktakesApi.mark(id, item.id, result);
      applyCounts(answer.counts);
      await refreshItems();
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('stocktakes.items.markFailed'),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
      if (ui.code === 'stocktake-closed') void stocktake.refetch();
    } finally {
      setBusyItem(null);
    }
  };

  const flag = async (item: StocktakeItem, flagged: boolean) => {
    if (!id) return;
    setBusyItem(item.id);
    try {
      const answer = await stocktakesApi.flag(id, item.id, flagged);
      applyCounts(answer.counts);
      await refreshItems();
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('stocktakes.items.flagFailed'),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
      if (ui.code === 'stocktake-closed') void stocktake.refetch();
    } finally {
      setBusyItem(null);
    }
  };

  const choose = (item: StocktakeItem, value: string) => {
    const next = new Map(plan);
    if (value === DEFAULT_CHOICE) next.delete(item.id);
    else next.set(item.id, value as Resolution);
    setPlan(next);
  };

  const bulk = (action: Resolution | 'default') => {
    const { plan: next, applied, skipped } = applyBulk(plan, selectedRows, action, perms);
    setPlan(next);
    toast({
      variant: skipped > 0 ? 'warning' : 'success',
      title: t('stocktakes.bulk.applied', { count: applied }),
      description: skipped > 0 ? t('stocktakes.bulk.skipped', { count: skipped }) : undefined,
    });
  };

  if (!id) {
    return <EmptyState icon={ClipboardCheck} title={t('stocktakes.view.notFound')} />;
  }
  if (stocktake.isLoading) {
    return (
      <div className="flex flex-col gap-3" data-skeleton>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (!s) {
    const ui = stocktake.error ? getApi().toUiError(stocktake.error) : null;
    return (
      <>
        <PageTitle title={t('stocktakes.title')} />
        <EmptyState
          icon={ClipboardCheck}
          headingLevel="h1"
          title={
            ui?.kind === 'not_found'
              ? t('stocktakes.view.notFound')
              : t('stocktakes.view.loadFailed')
          }
          actions={
            <Button asChild>
              <Link href={routes.stocktakes}>{t('stocktakes.view.back')}</Link>
            </Button>
          }
        />
      </>
    );
  }

  const counts = s.counts;
  const actionLabel = (action: Resolution) => t(`stocktakes.resolution.${action}`);
  const tagOf = (item: StocktakeItem) => item.asset_tag ?? item.code ?? '';
  const selectable = live && manage;
  const permissionText = permissionNote(perms);

  const choiceOptions = (item: StocktakeItem) => {
    const fallback = defaultAction(item, SHOWN_DEFAULTS) ?? 'ignore';
    const options: Array<{ value: string; label: string; disabled?: boolean }> = [
      {
        value: DEFAULT_CHOICE,
        label: t('stocktakes.resolution.default', { action: actionLabel(fallback) }),
      },
    ];
    // Mark lost / Move here / Check in here when the item may take them (never Move for a
    // checked-out asset or one registered here); off with the reason without the permission
    for (const choice of actionChoices(item, perms)) {
      options.push(
        choice.allowed
          ? { value: choice.action, label: actionLabel(choice.action) }
          : {
              value: `${NOT_ALLOWED}${choice.action}`,
              label: `${actionLabel(choice.action)} (${t(
                choice.needs === 'checkin'
                  ? 'stocktakes.resolution.needsCheckIn'
                  : 'stocktakes.resolution.needsAssetUpdate',
              )})`,
              disabled: true,
            },
      );
    }
    return options;
  };
  const doneLabel = (action: Resolution) => t(`stocktakes.resolution.done.${action}`);

  const columns: DataTableColumn<StocktakeItem>[] = [
    {
      id: 'tag',
      header: t('stocktakes.items.columns.tag'),
      mono: true,
      sticky: true,
      cell: (item) =>
        item.asset_id ? (
          <Link
            href={routes.assetView(item.asset_id, 'history')}
            aria-label={t('stocktakes.items.openAsset', { tag: tagOf(item) })}
            className="text-primary-text underline-offset-2 hover:underline"
          >
            {item.asset_tag}
          </Link>
        ) : (
          item.code
        ),
    },
    {
      id: 'name',
      header: t('stocktakes.items.columns.name'),
      maxWidth: '14rem',
      cell: (item) =>
        item.asset_name ?? t('stocktakes.items.unknownName', { code: item.code ?? '' }),
    },
    {
      id: 'registered',
      header: t('stocktakes.items.columns.registered'),
      cell: (item) => item.expected_location_name ?? '',
      maxWidth: '10rem',
    },
    {
      id: 'counted',
      header: t('stocktakes.items.columns.counted'),
      cell: (item) => item.scanned_location_name ?? '',
      maxWidth: '10rem',
      hideBelow: 'wide',
    },
    {
      id: 'result',
      header: t('stocktakes.items.columns.result'),
      cell: (item) => (
        // the badges on one line, the reason under them; the padding keeps a two-line cell off the
        // row lines (the table's cells have no vertical padding of their own)
        <span className="flex flex-col items-start gap-1 py-1.5">
          <span className="flex flex-wrap items-center gap-1">
            <ResultBadge item={item} />
            <ItemBadges item={item} />
          </span>
          <ItemDetail item={item} />
        </span>
      ),
    },
    {
      id: 'by',
      header: t('stocktakes.items.columns.by'),
      hideBelow: 'wide',
      cell: (item) =>
        item.counted_at ? (
          <span className="text-muted">
            {t('stocktakes.items.countedBy', {
              name: item.counted_by_name ?? '-',
              time: formatDateTime(item.counted_at),
            })}
            {item.method === 'manual' ? ` (${t('stocktakes.items.manual')})` : ''}
          </span>
        ) : null,
    },
  ];

  if (live && manage) {
    columns.push({
      id: 'mark',
      header: t('stocktakes.items.columns.action'),
      cell: (item) => {
        const tag = tagOf(item);
        const busy = busyItem === item.id;
        // Flag for review (ED-54): any item, set here or on the phone
        const flagButton = (
          <Button
            size="sm"
            disabled={busy}
            aria-label={t(
              item.flagged ? 'stocktakes.items.unflagLabel' : 'stocktakes.items.flagLabel',
              { tag },
            )}
            onClick={() => void flag(item, !item.flagged)}
          >
            <Flag aria-hidden className="size-4" />
            {t(item.flagged ? 'stocktakes.items.unflag' : 'stocktakes.items.flag')}
          </Button>
        );
        if (!item.expected) return flagButton;
        return item.result === 'pending' ? (
          <span className="flex items-center gap-1.5">
            <Button
              size="sm"
              disabled={busy}
              aria-label={t('stocktakes.items.markFoundLabel', { tag })}
              onClick={() => void mark(item, 'found')}
            >
              {t('stocktakes.items.markFound')}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              aria-label={t('stocktakes.items.markMissingLabel', { tag })}
              onClick={() => void mark(item, 'missing')}
            >
              {t('stocktakes.items.markMissing')}
            </Button>
            {flagButton}
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <Button
              size="sm"
              disabled={busy}
              aria-label={t('stocktakes.items.undoLabel', { tag })}
              onClick={() => void mark(item, 'pending')}
            >
              <Undo2 aria-hidden className="size-4" />
              {t('stocktakes.items.undo')}
            </Button>
            {flagButton}
          </span>
        );
      },
    });
    columns.push({
      id: 'choice',
      header: t('stocktakes.items.columns.resolution'),
      cell: (item) =>
        isVariance(item) ? (
          <Select
            size="sm"
            variant="ghost"
            aria-label={t('stocktakes.items.chooseLabel', { tag: tagOf(item) })}
            value={plan.get(item.id) ?? DEFAULT_CHOICE}
            onValueChange={(value) => choose(item, value)}
            options={choiceOptions(item)}
          />
        ) : null,
    });
  } else if (s.status === 'completed') {
    columns.push({
      id: 'resolution',
      header: t('stocktakes.items.columns.resolution'),
      cell: (item) =>
        item.resolution ? (
          <span className="inline-flex flex-wrap items-center gap-1">
            <span>{doneLabel(item.resolution)}</span>
            {item.resolution_status ? (
              <Badge tone={item.resolution_status === 'applied' ? 'success' : 'danger'}>
                {t(`stocktakes.resolution.${item.resolution_status}`)}
              </Badge>
            ) : null}
            {item.resolution_error ? (
              <span className="text-sm text-danger-text">{item.resolution_error}</span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted">{t('stocktakes.resolution.none')}</span>
        ),
    });
  }

  const resolutions = variance.data?.resolutions;
  const exportQuery = { stocktake_id: s.id, variance: true };

  return (
    <>
      <PageTitle title={s.name} />
      <nav aria-label={t('nav.breadcrumbs')} className="mb-2">
        <Link
          href={routes.stocktakes}
          className="inline-flex items-center gap-1 text-sm text-primary-text underline-offset-2 hover:underline"
        >
          <ChevronLeft aria-hidden className="size-4" />
          {t('stocktakes.view.back')}
        </Link>
      </nav>
      <PageHeader
        title={s.name}
        description={scopeText(s)}
        actions={
          <>
            <ExportButton
              resource="stocktake_items"
              query={exportQuery}
              label={t('stocktakes.view.export')}
            />
            {live && manage ? (
              <>
                <Button
                  onClick={() => {
                    setCancelNote('');
                    setCancelling(true);
                  }}
                >
                  <XCircle aria-hidden className="size-4" />
                  {t('stocktakes.view.cancel')}
                </Button>
                <Button variant="primary" onClick={() => setFinishing(true)}>
                  <Flag aria-hidden className="size-4" />
                  {t('stocktakes.view.finish')}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <section
        aria-label={t('stocktakes.counts.label')}
        className="mb-4 flex flex-col gap-2 rounded-lg border border-border bg-surface p-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <StocktakeStatusBadge status={s.status} />
          <ProgressBar percent={s.progress_percent} label={t('stocktakes.view.progressBar')} />
          <span className="text-sm text-muted" data-testid="stocktake-counts">
            {t('stocktakes.counts.expected')} {counts.expected} · {t('stocktakes.counts.found')}{' '}
            {counts.found} · {t('stocktakes.counts.missing')} {counts.missing} ·{' '}
            {t('stocktakes.counts.unexpected')} {counts.unexpected}
          </span>
        </div>
        <p className="text-sm text-muted">
          {t('stocktakes.view.startedBy', {
            time: formatDateTime(s.started_at),
            name: s.started_by_name ?? '-',
          })}
          {s.completed_at
            ? ` · ${t('stocktakes.view.completedBy', {
                time: formatDateTime(s.completed_at),
                name: s.completed_by_name ?? '-',
              })}`
            : ''}
          {s.cancelled_at
            ? ` · ${t('stocktakes.view.cancelledAt', { time: formatDateTime(s.cancelled_at) })}`
            : ''}
          {live ? ` · ${t('stocktakes.view.live')}` : ''}
        </p>
        {s.note ? <p className="text-sm">{t('stocktakes.view.note', { note: s.note })}</p> : null}
        {resolutions ? (
          <p className="text-base" data-testid="stocktake-resolutions">
            {t('stocktakes.view.resolutions', {
              lost: resolutions.marked_lost,
              moved: resolutions.moved,
              checkedIn: resolutions.checked_in,
              ignored: resolutions.ignored,
              failed: resolutions.failed,
            })}
          </p>
        ) : null}
      </section>

      {live && !manage ? <Banner className="mb-4">{t('stocktakes.view.noManage')}</Banner> : null}
      {live && manage && permissionText ? (
        <Banner className="mb-4">{t(permissionText)}</Banner>
      ) : null}

      {live && manage ? (
        <div className="mb-4">
          <StocktakeScan
            stocktake={s}
            onScanned={(result) => {
              applyCounts(result.counts);
              void refreshItems();
            }}
            onClosed={() => void stocktake.refetch()}
          />
        </div>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={t('stocktakes.items.tabsLabel')}>
          {ITEM_TABS.map((key) => (
            <TabsTrigger key={key} value={key} count={tabCount(key, counts)}>
              {t(`stocktakes.counts.${key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t('stocktakes.items.search')} hideOptional className="w-full max-w-sm">
              {(control) => (
                <Input
                  {...control}
                  type="search"
                  value={search}
                  placeholder={t('stocktakes.items.searchPlaceholder')}
                  onChange={(event) => setSearch(event.target.value)}
                />
              )}
            </Field>
          </div>
          {items.error && !items.data ? (
            <Banner
              tone="danger"
              action={<Button onClick={() => void items.refetch()}>{t('common.retry')}</Button>}
            >
              {t('stocktakes.view.loadFailed')}
            </Banner>
          ) : null}
          <DataTable
            label={t('stocktakes.items.tableLabel')}
            columns={columns}
            rows={rows}
            getRowId={(item) => item.id}
            getRowLabel={tagOf}
            loading={items.isLoading}
            density="compact"
            selectable={selectable}
            selectedIds={selected}
            onSelectedIdsChange={setSelected}
            empty={<EmptyState title={t('stocktakes.items.empty')} headingLevel="h3" />}
          />
          {selectable ? (
            <BulkActionBar count={selected.size} onClear={() => setSelected(new Set())}>
              <span className="text-sm text-muted">{t('stocktakes.bulk.label')}</span>
              <Button size="sm" disabled={!canUpdateAssets} onClick={() => bulk('mark_lost')}>
                {t('stocktakes.bulk.markLost')}
              </Button>
              <Button size="sm" disabled={!canUpdateAssets} onClick={() => bulk('move')}>
                {t('stocktakes.bulk.move')}
              </Button>
              <Button size="sm" disabled={!canCheckIn} onClick={() => bulk('check_in')}>
                {t('stocktakes.bulk.checkIn')}
              </Button>
              <Button size="sm" onClick={() => bulk('ignore')}>
                {t('stocktakes.bulk.ignore')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => bulk('default')}>
                {t('stocktakes.bulk.reset')}
              </Button>
            </BulkActionBar>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted" data-testid="stocktake-items-shown">
              {rows.length > 0 ? t('stocktakes.items.shown', { count: rows.length }) : ''}
            </p>
            {items.hasNextPage ? (
              <Button
                size="sm"
                loading={items.isFetchingNextPage}
                onClick={() => void items.fetchNextPage()}
              >
                {t('stocktakes.items.loadMore')}
              </Button>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>

      {/* kept open after completing: the dialog shows what was done */}
      {manage && (live || finishing) ? (
        <FinishDialog
          open={finishing}
          onOpenChange={setFinishing}
          stocktake={s}
          plan={plan}
          onPlanChange={setPlan}
          perms={perms}
          onCompleted={(result) => {
            client.setQueryData(stocktakeKey, result.stocktake);
            setPlan(new Map());
            void client.invalidateQueries({ queryKey: ['stocktakes'] });
            void client.invalidateQueries({ queryKey: ['assets'] });
            void client.invalidateQueries({ queryKey: ['asset'] });
            void client.invalidateQueries({ queryKey: ['asset-history'] });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t('stocktakes.cancel.title', { name: s.name })}
        description={t('stocktakes.cancel.description')}
        confirmLabel={t('stocktakes.cancel.confirm')}
        destructive
        onConfirm={async () => {
          const cancelled = await stocktakesApi.cancel(s.id, cancelNote.trim() || undefined);
          client.setQueryData(stocktakeKey, cancelled);
          setPlan(new Map());
          void client.invalidateQueries({ queryKey: ['stocktakes'] });
          toast({ variant: 'success', title: t('stocktakes.cancel.done') });
        }}
      >
        <Field label={t('stocktakes.cancel.note')}>
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              value={cancelNote}
              onChange={(event) => setCancelNote(event.target.value)}
            />
          )}
        </Field>
      </ConfirmDialog>
    </>
  );
}
