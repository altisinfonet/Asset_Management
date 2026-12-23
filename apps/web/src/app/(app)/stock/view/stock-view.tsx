'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Boxes,
  ClipboardList,
  FileText,
  LogOut,
  PackagePlus,
  Pencil,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { DetailCard, detailCardClass } from '@/components/detail/detail-card';
import { DetailColumns } from '@/components/detail/detail-columns';
import { DetailList, type DetailRow } from '@/components/detail/detail-list';
import { MoreMenu } from '@/components/detail/more-menu';
import { AttachmentsPanel } from '@/components/files/attachments-panel';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { StockFormDialog } from '@/components/stock/stock-form-dialog';
import {
  CheckoutAccessoryDialog,
  MinimumDialog,
  MovementDialog,
  ReturnAccessoryDialog,
  type MovementMode,
} from '@/components/stock/stock-dialogs';
import { StockBar, StockLevelBadge, useStockCategories } from '@/components/stock/stock-parts';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { useLookups } from '@/lib/registry/queries';
import type { Page, Versioned } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import {
  accessoriesApi,
  consumablesApi,
  type Accessory,
  type Assignment,
  type Consumable,
  type StockKind,
  type StockMovement,
  type StockReason,
} from '@/lib/stock/api';
import { outstanding, unitsLeft } from '@/lib/stock/helpers';

const ALL = '__all__';
const REASONS: StockReason[] = ['receive', 'issue', 'return', 'adjust', 'correction'];

/**
 * One accessory or consumable (WEB-19): the stock summary with its level bar and minimum, the
 * actions that fit the kind, and tabs for who holds it (accessories) or the stock ledger
 * (consumables), the details and the files. On `/stock/view?kind=&id=` (ADR-0002).
 */
export function StockView() {
  const { t } = useI18n();
  const params = useSearchParams();
  const id = params.get('id');
  const kindParam = params.get('kind');
  const kind: StockKind = kindParam === 'consumable' ? 'consumable' : 'accessory';
  if (!id) {
    return (
      <>
        <PageTitle title={t('stockView.title')} />
        <EmptyState
          headingLevel="h1"
          icon={Boxes}
          title={<span data-testid="no-stock-item">{t('stockView.noneSelected')}</span>}
          description={t('stockView.noneSelectedHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.stock(kind)}>{t('stockView.backToList')}</Link>
            </Button>
          }
        />
      </>
    );
  }
  return <StockItemView kind={kind} id={id} />;
}

function StockItemView({ kind, id }: { kind: StockKind; id: string }) {
  const { t, formatDate } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const lookups = useLookups();
  const categories = useStockCategories(kind);
  const [editing, setEditing] = useState(false);
  const [minimumOpen, setMinimumOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [movement, setMovement] = useState<MovementMode | null>(null);
  const [returning, setReturning] = useState<{ assignment: Assignment; holder: string } | null>(
    null,
  );

  const item = useQuery<Versioned<Accessory | Consumable>>({
    queryKey: ['stock', kind, id],
    queryFn: () => (kind === 'accessory' ? accessoriesApi.get(id) : consumablesApi.get(id)),
    retry: false,
  });

  const defaultTab = kind === 'accessory' ? 'holders' : 'movements';
  const tabParam = params.get('tab');
  const tabs = kind === 'accessory' ? ['holders', 'history', 'files'] : ['movements', 'files'];
  const tab = tabs.includes(tabParam ?? '') ? (tabParam as string) : defaultTab;
  const setTab = (next: string) =>
    router.replace(routes.stockView(kind, id, next === defaultTab ? undefined : next));

  if (item.isLoading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <PageTitle title={t('stockView.title')} />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full max-w-3xl" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (item.error || !item.data) {
    const ui = getApi().toUiError(item.error);
    const missing = ui.kind === 'not_found' || ui.kind === 'forbidden';
    return missing ? (
      <>
        <PageTitle title={t('stockView.notFoundTitle')} />
        <EmptyState
          headingLevel="h1"
          icon={Boxes}
          title={<span data-testid="stock-not-found">{t('stockView.notFoundTitle')}</span>}
          description={t('stockView.notFoundHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.stock(kind)}>{t('stockView.backToList')}</Link>
            </Button>
          }
        />
      </>
    ) : (
      <Banner
        tone="danger"
        title={t('stockView.loadFailed')}
        action={<Button onClick={() => void item.refetch()}>{t('common.retry')}</Button>}
      >
        {t(ui.messageKey)}
      </Banner>
    );
  }

  const { value, etag } = item.data;
  const archived = !!value.archived_at;
  const accessory = kind === 'accessory' ? (value as Accessory) : null;
  const consumable = kind === 'consumable' ? (value as Consumable) : null;
  const left = unitsLeft(value, kind);
  const minimum = value.min_qty ?? 0;
  const manage = can(kind === 'accessory' ? 'accessory:manage' : 'consumable:manage');
  const refresh = () => client.invalidateQueries({ queryKey: ['stock'] });
  const categoryName = categories.data?.find((c) => c.id === value.category_id)?.name ?? '';

  // the category is in the header: not listed again here (nothing twice)
  const detailRows: DetailRow[] = [
    { label: t('stockView.details.location'), value: lookups.locationLabel(value.location_id) },
    {
      label: t('stockView.details.manufacturer'),
      value: lookups.manufacturerById.get(value.manufacturer_id ?? '')?.name ?? '',
    },
    {
      label: t('stockView.details.vendor'),
      value: lookups.vendorById.get(value.vendor_id ?? '')?.name ?? '',
    },
    { label: t('stockView.details.modelNumber'), value: value.model_number ?? '' },
    {
      label: t('stockView.details.purchaseDate'),
      value: accessory?.purchase_date
        ? formatDate(`${accessory.purchase_date}T00:00:00Z`, { timeZone: 'UTC' })
        : '',
    },
    { label: t('stockView.details.unit'), value: consumable ? (consumable.unit ?? 'each') : '' },
    { label: t('stockView.details.notes'), value: value.notes ?? '' },
  ];
  const editable = manage && !archived;
  const canAdjust = !!consumable && can('consumable:adjust') && !archived;

  return (
    <>
      <PageTitle title={value.name} />
      <PageHeader
        title={value.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StockLevelBadge available={left} minimum={minimum} />
            {categoryName ? <span>{categoryName}</span> : null}
            {archived ? <Badge tone="warning">{t('stockView.archivedBadge')}</Badge> : null}
          </span>
        }
        actions={
          <>
            {accessory && can('accessory:checkout') && !archived ? (
              <Button
                variant="primary"
                disabled={(accessory.qty_available ?? 0) < 1}
                onClick={() => setCheckoutOpen(true)}
              >
                <LogOut aria-hidden className="size-4" />
                {t('stock.rowActions.checkOut')}
              </Button>
            ) : null}
            {consumable && can('consumable:adjust') && !archived ? (
              <>
                <Button variant="primary" onClick={() => setMovement('receive')}>
                  <PackagePlus aria-hidden className="size-4" />
                  {t('stock.rowActions.receive')}
                </Button>
                <Button
                  disabled={(consumable.qty_on_hand ?? 0) < 1}
                  onClick={() => setMovement('consume')}
                >
                  {t('stock.rowActions.consume')}
                </Button>
              </>
            ) : null}
            {editable ? (
              <Button onClick={() => setEditing(true)}>
                <Pencil aria-hidden className="size-4" />
                {t('common.edit')}
              </Button>
            ) : null}
            {/* 2026-12-23 layout: Adjust count and Archive (red) in More; one of them alone is a button */}
            <MoreMenu
              testId="stock-more"
              entries={[
                ...(canAdjust
                  ? [
                      {
                        id: 'adjust',
                        label: t('stockView.adjustCount'),
                        icon: ClipboardList,
                        onSelect: () => setMovement('adjust'),
                      },
                    ]
                  : []),
                'separator',
                ...(editable
                  ? [
                      {
                        id: 'archive',
                        label: t('stockView.archive'),
                        icon: Archive,
                        danger: true,
                        onSelect: () => setArchiveOpen(true),
                      },
                    ]
                  : []),
              ]}
            />
          </>
        }
      />

      {/* 2026-12-23 layout: who holds it (or the stock ledger) and the files in the main column;
          the counts and the details beside them, the counts first on a narrow screen */}
      <DetailColumns
        testId="stock-overview"
        sideBefore={1}
        side={[
          <DetailCard
            key="summary"
            title={t('stockView.summary')}
            icon={Boxes}
            testId="stock-summary-card"
          >
            <div className="@container flex flex-col gap-3">
              <dl
                className={
                  accessory ? 'grid grid-cols-2 gap-4 @sm:grid-cols-4' : 'grid grid-cols-2 gap-4'
                }
              >
                {accessory ? (
                  <>
                    <Figure label={t('stockView.totals.total')} value={accessory.qty_total} />
                    <Figure label={t('stockView.totals.out')} value={accessory.qty_checked_out} />
                    <Figure
                      label={t('stockView.totals.available')}
                      value={accessory.qty_available}
                      testId="figure-available"
                    />
                  </>
                ) : (
                  <Figure
                    label={t('stockView.totals.onHand')}
                    value={`${consumable!.qty_on_hand} ${consumable!.unit ?? ''}`.trim()}
                    testId="figure-on-hand"
                  />
                )}
                <Figure
                  label={t('stockView.totals.minimum')}
                  value={minimum}
                  testId="figure-minimum"
                />
              </dl>
              <StockBar
                value={left}
                total={accessory ? accessory.qty_total : Math.max(left, minimum * 2, 1)}
                minimum={minimum}
                label={t('stock.levelBar', {
                  name: value.name,
                  value: left,
                  total: accessory ? accessory.qty_total : Math.max(left, minimum * 2, 1),
                })}
              />
              {manage && !archived ? (
                <div>
                  <Button size="sm" onClick={() => setMinimumOpen(true)}>
                    {t('stockView.changeMinimum')}
                  </Button>
                </div>
              ) : null}
            </div>
          </DetailCard>,
          <DetailCard
            key="details"
            title={t('stockView.tabs.details')}
            icon={FileText}
            testId="stock-details-card"
          >
            <DetailList rows={detailRows} />
          </DetailCard>,
        ]}
        main={
          // the tabs and what they show are one card, beside the cards of the side column
          <Tabs value={tab} onValueChange={setTab} className={detailCardClass}>
            <TabsList aria-label={t('stockView.tabsLabel')}>
              {accessory ? (
                <>
                  <TabsTrigger value="holders">{t('stockView.tabs.holders')}</TabsTrigger>
                  <TabsTrigger value="history">{t('stockView.tabs.history')}</TabsTrigger>
                </>
              ) : (
                <TabsTrigger value="movements">{t('stockView.tabs.movements')}</TabsTrigger>
              )}
              <TabsTrigger value="files">{t('stockView.tabs.files')}</TabsTrigger>
            </TabsList>
            {accessory ? (
              <>
                <TabsContent value="holders">
                  <AssignmentsList
                    accessoryId={id}
                    state="open"
                    canReturn={can('accessory:checkout') && !archived}
                    onReturn={(assignment, holder) => setReturning({ assignment, holder })}
                  />
                </TabsContent>
                <TabsContent value="history">
                  <AssignmentsList accessoryId={id} state="closed" canReturn={false} />
                </TabsContent>
              </>
            ) : (
              <TabsContent value="movements">
                <MovementsList consumableId={id} />
              </TabsContent>
            )}
            <TabsContent value="files">
              {can('attachment:read') ? (
                <AttachmentsPanel
                  entityType={kind}
                  entityId={id}
                  canWrite={can('attachment:write') && !archived}
                />
              ) : (
                <p className="text-base text-muted">{t('files.noAccess')}</p>
              )}
            </TabsContent>
          </Tabs>
        }
      />

      <StockFormDialog
        open={editing}
        onOpenChange={setEditing}
        kind={kind}
        item={
          accessory
            ? { kind: 'accessory', value: accessory, etag }
            : { kind: 'consumable', value: consumable!, etag }
        }
      />
      <MinimumDialog
        open={minimumOpen}
        onOpenChange={setMinimumOpen}
        kind={kind}
        item={value}
        etag={etag}
      />
      <CheckoutAccessoryDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        accessory={accessory}
      />
      <ReturnAccessoryDialog
        open={returning !== null}
        onOpenChange={(open) => !open && setReturning(null)}
        accessory={accessory}
        assignment={returning?.assignment ?? null}
        holder={returning?.holder ?? ''}
      />
      <MovementDialog
        open={movement !== null}
        onOpenChange={(open) => !open && setMovement(null)}
        consumable={consumable}
        mode={movement ?? 'receive'}
      />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={t('stockView.archiveTitle', { name: value.name })}
        description={t('stockView.archiveDescription')}
        confirmLabel={t('stockView.archive')}
        destructive
        errorText={(error) =>
          error.code === 'stock-on-hand'
            ? accessory
              ? t('stockView.stockOnHandAccessory', { qty: String(accessory.qty_total) })
              : t('stockView.stockOnHandConsumable', {
                  qty: `${consumable!.qty_on_hand} ${consumable!.unit ?? ''}`.trim(),
                })
            : undefined
        }
        onConfirm={async () => {
          if (accessory) await accessoriesApi.archive(id, etag);
          else await consumablesApi.archive(id, etag);
          await refresh();
          toast({ variant: 'success', title: t('stockView.archived', { name: value.name }) });
          router.push(routes.stock(kind));
        }}
      />
    </>
  );
}

function Figure({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-semibold" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

/** Follow `next_cursor` page by page ("Load more"). */
function useCursorList<T>(
  key: readonly unknown[],
  load: (cursor: string | undefined) => Promise<Page<T>>,
) {
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => load(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
  });
  return { query, rows: query.data?.pages.flatMap((page) => page.data) ?? [] };
}

// ---- who holds an accessory ------------------------------------------------------------------

function AssignmentsList({
  accessoryId,
  state,
  canReturn,
  onReturn,
}: {
  accessoryId: string;
  state: 'open' | 'closed';
  canReturn: boolean;
  onReturn?: (assignment: Assignment, holder: string) => void;
}) {
  const { t, formatDate, formatDateTime } = useI18n();
  const { query, rows } = useCursorList(
    ['stock', 'accessory', accessoryId, 'assignments', state],
    (cursor) => accessoriesApi.assignments(accessoryId, { state, cursor, limit: 50 }),
  );
  if (query.isLoading) return <Skeleton className="h-24 w-full max-w-3xl" />;
  if (query.error) return <Banner tone="danger">{t('stockView.holders.loadFailed')}</Banner>;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Boxes}
        title={state === 'open' ? t('stockView.holders.none') : t('stockView.holders.closedNone')}
        description={state === 'open' ? t('stockView.holders.noneHint') : undefined}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[40rem] text-start text-base">
          <caption className="sr-only">{t('stockView.holders.label')}</caption>
          <thead>
            <tr className="border-b border-border text-sm text-muted">
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('stockView.holders.who')}
              </th>
              <th scope="col" className="py-2 pe-4 text-end font-medium">
                {t('stockView.holders.quantity')}
              </th>
              <th scope="col" className="py-2 pe-4 text-end font-medium">
                {t('stockView.holders.returned')}
              </th>
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('stockView.holders.since')}
              </th>
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('stockView.holders.due')}
              </th>
              <th scope="col" className="py-2 font-medium">
                <span className="sr-only">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((assignment) => (
              <tr key={assignment.id} className="border-b border-border last:border-b-0">
                <th scope="row" className="py-2 pe-4 font-normal">
                  <HolderName assignment={assignment} render={(name) => name} />
                </th>
                <td className="py-2 pe-4 text-end">{assignment.quantity}</td>
                <td className="py-2 pe-4 text-end">{assignment.quantity_returned}</td>
                <td className="py-2 pe-4 whitespace-nowrap">
                  {formatDateTime(assignment.checked_out_at)}
                </td>
                <td className="py-2 pe-4 whitespace-nowrap">
                  {assignment.expected_return ? (
                    <span className="inline-flex items-center gap-2">
                      {formatDate(`${assignment.expected_return}T00:00:00Z`, { timeZone: 'UTC' })}
                      {assignment.overdue ? (
                        <Badge tone="danger">{t('stockView.holders.overdue')}</Badge>
                      ) : null}
                    </span>
                  ) : (
                    ''
                  )}
                </td>
                <td className="py-2 text-end">
                  {canReturn && outstanding(assignment) > 0 ? (
                    <HolderName
                      assignment={assignment}
                      render={(name) => (
                        <Button
                          size="sm"
                          aria-label={t('stockView.holders.returnNamed', { name })}
                          onClick={() => onReturn?.(assignment, name)}
                        >
                          <Undo2 aria-hidden className="size-4" />
                          {t('stockView.holders.returnAction')}
                        </Button>
                      )}
                    />
                  ) : state === 'open' ? null : (
                    <span className="text-sm text-muted">
                      {t('stockView.holders.fullyReturned')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {query.hasNextPage ? (
        <div>
          <Button
            size="sm"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('stockView.movements.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The name of whoever or wherever an assignment points at: the API sends it with the assignment
 * (`target_name`), so a long list needs no lookup per row. A person and an asset link to their page.
 */
function HolderName({
  assignment,
  render,
}: {
  assignment: Assignment;
  render: (name: string) => ReactNode;
}) {
  const name = assignment.target_name ?? '';
  const content = render(name);
  if (assignment.person_id && typeof content === 'string') {
    return (
      <Link
        href={routes.personView(assignment.person_id)}
        className="rounded-sm text-primary-text underline underline-offset-2"
      >
        {content}
      </Link>
    );
  }
  if (assignment.target_asset_id && typeof content === 'string') {
    return (
      <Link
        href={routes.assetView(assignment.target_asset_id)}
        className="rounded-sm text-primary-text underline underline-offset-2"
      >
        {content}
      </Link>
    );
  }
  return <>{content}</>;
}

// ---- the stock ledger of a consumable ----------------------------------------------------------

function MovementsList({ consumableId }: { consumableId: string }) {
  const { t, formatDateTime } = useI18n();
  const [reason, setReason] = useState('');
  const { query, rows } = useCursorList(
    ['stock', 'consumable', consumableId, 'movements', reason],
    (cursor) =>
      consumablesApi.movements(consumableId, {
        cursor,
        limit: 50,
        ...(reason ? { reason: [reason as StockReason] } : {}),
      }),
  );
  return (
    <div className="flex flex-col gap-3">
      <label className="flex w-fit flex-col gap-1.5 text-sm font-medium">
        {t('stockView.movements.filter')}
        <Select
          aria-label={t('stockView.movements.filter')}
          value={reason || ALL}
          className="w-52"
          onValueChange={(v) => setReason(v === ALL ? '' : v)}
          options={[
            { value: ALL, label: t('stockView.movements.allReasons') },
            ...REASONS.map((r) => ({ value: r, label: t(`stockView.movements.reasons.${r}`) })),
          ]}
        />
      </label>
      {query.isLoading ? <Skeleton className="h-24 w-full max-w-3xl" /> : null}
      {query.error ? <Banner tone="danger">{t('stockView.movements.loadFailed')}</Banner> : null}
      {query.isSuccess && rows.length === 0 ? (
        <EmptyState icon={Boxes} title={t('stockView.movements.none')} />
      ) : null}
      {rows.length > 0 ? (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[36rem] text-start text-base">
            <caption className="sr-only">{t('stockView.movements.label')}</caption>
            <thead>
              <tr className="border-b border-border text-sm text-muted">
                <th scope="col" className="py-2 pe-4 font-medium">
                  {t('stockView.movements.date')}
                </th>
                <th scope="col" className="py-2 pe-4 font-medium">
                  {t('stockView.movements.reason')}
                </th>
                <th scope="col" className="py-2 pe-4 text-end font-medium">
                  {t('stockView.movements.change')}
                </th>
                <th scope="col" className="py-2 pe-4 text-end font-medium">
                  {t('stockView.movements.balance')}
                </th>
                <th scope="col" className="py-2 font-medium">
                  {t('stockView.movements.note')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((movement: StockMovement) => (
                <tr key={movement.id} className="border-b border-border last:border-b-0">
                  <td className="py-2 pe-4 whitespace-nowrap">{formatDateTime(movement.at)}</td>
                  <td className="py-2 pe-4">
                    {t(`stockView.movements.reasons.${movement.reason}`)}
                  </td>
                  <td className="py-2 pe-4 text-end font-tag">
                    {movement.qty_delta > 0 ? `+${movement.qty_delta}` : movement.qty_delta}
                  </td>
                  <td className="py-2 pe-4 text-end font-tag">{movement.balance_after}</td>
                  <td className="py-2">{movement.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {query.hasNextPage ? (
        <div>
          <Button
            size="sm"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t('stockView.movements.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
