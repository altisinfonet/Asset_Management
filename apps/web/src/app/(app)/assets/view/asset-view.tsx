'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowRightLeft,
  ChevronDown,
  CopyPlus,
  Copy,
  LogIn,
  MapPinCheck,
  SearchX,
  Trash2,
  LogOut,
  PackageSearch,
  Pencil,
  Printer,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCustody } from '@/components/custody/custody-provider';
import { AttachmentsPanel } from '@/components/files/attachments-panel';
import { LicenseSeatsCard } from '@/components/licenses/license-seats-card';
import { CustodyPhotosSection } from '@/components/files/custody-photos';
import { useLabels } from '@/components/labels/labels-provider';
import {
  DisposeDialog,
  MarkFoundDialog,
  MarkLostDialog,
} from '@/components/lifecycle/lifecycle-dialogs';
import { AssetRepairs } from '@/components/repairs/asset-repairs';
import { NoRepairNotice } from '@/components/repairs/no-repair-notice';
import {
  AssetDetailCards,
  AssetStatusBadge,
  AssetWhereAndWho,
} from '@/components/registry/asset-details';
import { DepreciationCard } from '@/components/registry/depreciation-card';
import { AssetPhoto } from '@/components/registry/asset-photo';
import {
  HISTORY_FILTERS,
  HistoryTimeline,
  type HistoryFilter,
} from '@/components/registry/history-timeline';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { useBreadcrumbLabel } from '@/components/app-shell/breadcrumb-label';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { assetsApi } from '@/lib/registry/api';
import { useLookups } from '@/lib/registry/queries';
import { availableActions, type CustodyAction } from '@/lib/custody/helpers';
import { lifecycleActions, type LifecycleAction } from '@/lib/registry/lifecycle';
import { moreMenuItems } from '@/lib/registry/asset-menu';
import { routes } from '@/lib/routes';
import { uiErrorText } from '@/lib/error-text';
import { copyText } from '@/lib/clipboard';

const TABS = ['overview', 'history', 'repairs', 'attachments'] as const;
type Tab = (typeof TABS)[number];

/**
 * Asset detail (WEB-05) on the query-string route `/assets/view?id=<uuid>` (ADR-0002). A scanned
 * code arrives as `?code=` (QR links `/s/<code>` redirect here) and is resolved to the asset, then
 * the URL is replaced by the canonical `?id=`. Tabs are URL-addressable (`?tab=history`).
 */
export function AssetView() {
  const { t } = useI18n();
  const params = useSearchParams();
  const id = params.get('id');
  const code = params.get('code');

  if (!id && !code) {
    return (
      <>
        <PageTitle title={t('assetView.title')} />
        <EmptyState
          headingLevel="h1"
          icon={PackageSearch}
          title={<span data-testid="no-asset">{t('assetView.noneSelected')}</span>}
          description={t('assetView.noneSelectedHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.assets}>{t('assetView.backToList')}</Link>
            </Button>
          }
        />
      </>
    );
  }
  return id ? <AssetById id={id} /> : <AssetByCode code={code!} />;
}

function NotFound({ testId }: { testId: string }) {
  const { t } = useI18n();
  return (
    <>
      <PageTitle title={t('assetView.notFoundTitle')} />
      <EmptyState
        headingLevel="h1"
        icon={PackageSearch}
        title={<span data-testid={testId}>{t('assetView.notFoundTitle')}</span>}
        description={t('assetView.notFoundHint')}
        actions={
          <Button asChild variant="primary">
            <Link href={routes.assets}>{t('assetView.backToList')}</Link>
          </Button>
        }
      />
    </>
  );
}

/** Resolve a scanned tag or QR code, then continue on the canonical `?id=` URL. */
function AssetByCode({ code }: { code: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const resolved = useQuery({
    queryKey: ['asset-code', code],
    queryFn: () => assetsApi.resolve(code),
    retry: false,
  });
  useEffect(() => {
    if (resolved.data) router.replace(routes.assetView(resolved.data.asset.id));
  }, [resolved.data, router]);

  if (resolved.error) {
    const err = getApi().toUiError(resolved.error);
    if (err.kind === 'not_found') return <NotFound testId="asset-not-found" />;
    return <LoadError error={resolved.error} onRetry={() => void resolved.refetch()} />;
  }
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <PageTitle title={t('assetView.title')} />
      <Skeleton className="h-8 w-64" />
      <span className="sr-only" data-testid="asset-code">
        {code}
      </span>
      <span className="sr-only">{t('assetView.resolvingCode', { code })}</span>
    </div>
  );
}

function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n();
  const ui = getApi().toUiError(error);
  if (ui.kind === 'forbidden') {
    return <NotFound testId="asset-not-found" />;
  }
  return (
    <Banner
      tone="danger"
      title={t('assetView.loadFailed')}
      action={<Button onClick={onRetry}>{t('common.retry')}</Button>}
    >
      {t(ui.messageKey)}
      {ui.requestId ? (
        <span className="mt-1 block font-tag text-xs">
          {t('access.requestId', { id: ui.requestId })}
        </span>
      ) : null}
    </Banner>
  );
}

function AssetById({ id }: { id: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const lookups = useLookups();
  const custody = useCustody();
  const labels = useLabels();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [lifecycle, setLifecycle] = useState<LifecycleAction | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const tabParam = params.get('tab');
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? '')
    ? (tabParam as Tab)
    : 'overview';

  const asset = useQuery({
    queryKey: ['asset', id],
    queryFn: () => assetsApi.get(id, ['model', 'category', 'location', 'vendor']),
    retry: false,
  });
  const history = useInfiniteQuery({
    queryKey: ['asset-history', id, historyFilter],
    queryFn: ({ pageParam }) =>
      assetsApi.history(id, {
        cursor: pageParam,
        limit: 20,
        ...(historyFilter === 'all' ? {} : { event_type: HISTORY_FILTERS[historyFilter] }),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    enabled: asset.isSuccess,
  });
  // AT-044: the breadcrumb names the asset by its tag ("Assets > LAP00040")
  useBreadcrumbLabel(asset.data?.value.asset_tag);

  // Arriving from a scan (`&scanned=1`), focus stays in the top bar's scan field so a scanner can read
  // label after label (founder decision, walk-through step 17); the scan provider announces the asset.

  if (asset.isLoading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <PageTitle title={t('assetView.title')} />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full max-w-3xl" />
        <span className="sr-only" data-testid="asset-id">
          {id}
        </span>
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (asset.error || !asset.data) {
    const ui = getApi().toUiError(asset.error);
    if (ui.kind === 'not_found') return <NotFound testId="asset-not-found" />;
    return <LoadError error={asset.error} onRetry={() => void asset.refetch()} />;
  }

  const { value, etag } = asset.data;
  const archived = !!value.archived_at;
  const modelName = lookups.modelById.get(value.model_id ?? '')?.name;
  const title = value.name ?? modelName ?? value.asset_tag;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['asset', id] });
    await queryClient.invalidateQueries({ queryKey: ['asset-history', id] });
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
  };

  const actions = availableActions(value, can);
  const ACTION_ICON: Record<CustodyAction, LucideIcon> = {
    checkout: LogOut,
    checkin: LogIn,
    transfer: ArrowRightLeft,
  };
  // M2-LIFE-05: lost, found and dispose; "Mark as found" leads when the asset is lost
  const lifecycleOffered = lifecycleActions(value, can);
  // 2026-12-23 layout: the rare and destructive actions are in one "More" menu
  const more = moreMenuItems(value, can, lifecycleOffered);
  const canEdit = can('asset:update') && !archived;
  const copyTag = () => {
    void copyText(value.asset_tag).then((copied) =>
      toast(
        copied
          ? { variant: 'success', title: t('assets.tagCopied', { tag: value.asset_tag }) }
          : { variant: 'danger', title: t('assets.tagCopyFailed') },
      ),
    );
  };
  const disposal = value.disposal;

  const setTab = (next: string) => {
    const query = new URLSearchParams(params.toString());
    if (next === 'overview') query.delete('tab');
    else query.set('tab', next);
    router.replace(`${routes.assetView(id).split('?')[0]}?${query.toString()}`);
  };

  const historyEvents = history.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <>
      <PageTitle title={`${value.asset_tag} ${title}`} />
      <p className="sr-only">
        <span data-testid="asset-id">{id}</span>
      </p>
      <div className="flex items-start gap-4">
        <AssetPhoto
          attachmentId={value.image_attachment_id}
          name={`${value.asset_tag} ${title}`}
          className="mb-4 shrink-0"
        />
        <PageHeader
          className="min-w-0 flex-1"
          title={title}
          description={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-tag" data-testid="asset-tag">
                {value.asset_tag}
              </span>
              {value.serial ? (
                <span>
                  {t('assets.columns.serial')} <span className="font-tag">{value.serial}</span>
                </span>
              ) : null}
              <AssetStatusBadge asset={value} lookups={lookups} />
              {archived ? (
                <span className="font-medium text-warning-text">
                  {t('assetView.archivedBadge')}
                </span>
              ) : null}
            </span>
          }
          actions={
            <>
              {actions.map((action, index) => {
                const Icon = ACTION_ICON[action];
                return (
                  <Button
                    key={action}
                    variant={index === 0 ? 'primary' : 'secondary'}
                    onClick={() => custody.open({ assets: [value], action, onDone: refresh })}
                  >
                    <Icon aria-hidden className="size-4" />
                    {t(`custody.tabs.${action}`)}
                  </Button>
                );
              })}
              {lifecycleOffered.includes('mark_found') ? (
                <Button
                  variant={actions.length === 0 ? 'primary' : 'secondary'}
                  onClick={() => setLifecycle('mark_found')}
                >
                  <MapPinCheck aria-hidden className="size-4" />
                  {t('lifecycle.actions.mark_found')}
                </Button>
              ) : null}
              {canEdit ? (
                <Button asChild>
                  <Link href={routes.assetEdit(id)}>
                    <Pencil aria-hidden className="size-4" />
                    {t('common.edit')}
                  </Link>
                </Button>
              ) : null}
              {can('asset:label') && !archived ? (
                <Button onClick={() => labels.open({ kind: 'assets', assets: [value] })}>
                  <Printer aria-hidden className="size-4" />
                  {t('labels.print')}
                </Button>
              ) : null}
              {can('asset:delete') && archived ? (
                <Button
                  onClick={async () => {
                    try {
                      await assetsApi.restore(id, etag);
                      await refresh();
                      toast({ variant: 'success', title: t('assetView.restored') });
                    } catch (err) {
                      const ui = getApi().toUiError(err);
                      toast({
                        variant: 'danger',
                        title: uiErrorText(t, ui),
                        requestId: ui.requestId,
                      });
                    }
                  }}
                >
                  <RotateCcw aria-hidden className="size-4" />
                  {t('assetView.restore')}
                </Button>
              ) : null}
              {more.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button data-testid="asset-more">
                      {t('assetView.more')}
                      <ChevronDown aria-hidden className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {more.map((item) => {
                      switch (item) {
                        case 'separator':
                          return <DropdownMenuSeparator key={item} />;
                        case 'copy_tag':
                          return (
                            <DropdownMenuItem key={item} onSelect={copyTag}>
                              <Copy aria-hidden className="size-4" />
                              {t('assetView.copyTag')}
                            </DropdownMenuItem>
                          );
                        case 'clone':
                          return (
                            <DropdownMenuItem key={item} asChild>
                              <Link href={routes.assetClone(id)}>
                                <CopyPlus aria-hidden className="size-4" />
                                {t('assetView.clone')}
                              </Link>
                            </DropdownMenuItem>
                          );
                        case 'mark_lost':
                          return (
                            <DropdownMenuItem key={item} onSelect={() => setLifecycle('mark_lost')}>
                              <SearchX aria-hidden className="size-4" />
                              {t('lifecycle.actions.mark_lost')}
                            </DropdownMenuItem>
                          );
                        case 'dispose':
                          return (
                            <DropdownMenuItem
                              key={item}
                              className="text-danger-text"
                              onSelect={() => setLifecycle('dispose')}
                            >
                              <Trash2 aria-hidden className="size-4" />
                              {t('lifecycle.actions.dispose')}
                            </DropdownMenuItem>
                          );
                        case 'archive':
                          return (
                            <DropdownMenuItem
                              key={item}
                              className="text-danger-text"
                              onSelect={() => setArchiveOpen(true)}
                            >
                              <Archive aria-hidden className="size-4" />
                              {t('common.archive')}
                            </DropdownMenuItem>
                          );
                      }
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </>
          }
        />
      </div>
      {archived && disposal ? (
        <Banner tone="info" className="mb-4 max-w-3xl">
          <span data-testid="disposal-banner">
            {t('lifecycle.dispose.disposedBanner', {
              date: disposal.disposed_on,
              reason: t(`lifecycle.dispose.reasons.${disposal.reason}`),
            })}
            {disposal.note ? ` ${disposal.note}` : ''}
          </span>
        </Banner>
      ) : null}
      {archived ? null : (
        <div className="mb-4 empty:hidden">
          <NoRepairNotice
            asset={{ id, asset_tag: value.asset_tag }}
            statusId={value.status_id}
            variant="banner"
          />
        </div>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={t('assetView.tabsLabel')}>
          <TabsTrigger value="overview">{t('assetView.tabs.overview')}</TabsTrigger>
          <TabsTrigger
            value="history"
            count={history.isSuccess && !history.hasNextPage ? historyEvents.length : undefined}
          >
            {t('assetView.tabs.history')}
          </TabsTrigger>
          <TabsTrigger value="repairs">{t('assetView.tabs.repairs')}</TabsTrigger>
          <TabsTrigger value="attachments">{t('assetView.tabs.attachments')}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          {/* 2026-12-23 layout: one column below lg (Where and who first), two from lg: the
              details in the main column, Where and who, Book value and Licences beside them.
              The grid places them, so the reading order is the same at every width. */}
          <div
            data-testid="asset-overview"
            className="grid max-w-3xl grid-cols-1 items-start gap-4 lg:max-w-none lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_auto_auto_1fr]"
          >
            <div className="lg:col-start-2 lg:row-start-1">
              <AssetWhereAndWho asset={value} lookups={lookups} />
            </div>
            <div className="flex flex-col gap-4 lg:col-start-1 lg:row-span-4 lg:row-start-1">
              <AssetDetailCards
                asset={value}
                lookups={lookups}
                editHref={canEdit ? routes.assetEdit(id) : undefined}
              />
            </div>
            <div className="lg:col-start-2 lg:row-start-2">
              <DepreciationCard assetId={value.id} />
            </div>
            <div className="empty:hidden lg:col-start-2 lg:row-start-3">
              <LicenseSeatsCard holder="asset" id={value.id} />
            </div>
          </div>
        </TabsContent>
        <TabsContent value="history">
          <HistoryTimeline
            events={historyEvents}
            loading={history.isLoading}
            error={history.error}
            hasMore={!!history.hasNextPage}
            loadingMore={history.isFetchingNextPage}
            onMore={() => void history.fetchNextPage()}
            filter={historyFilter}
            onFilterChange={setHistoryFilter}
            onRetry={() => void history.refetch()}
          />
        </TabsContent>
        <TabsContent value="repairs">
          {can('repair:read') ? (
            <AssetRepairs asset={{ id, asset_tag: value.asset_tag }} archived={archived} />
          ) : (
            <p className="text-base text-muted">{t('repairs.assetTab.none')}</p>
          )}
        </TabsContent>
        <TabsContent value="attachments">
          {can('attachment:read') ? (
            <div className="flex flex-col gap-8">
              <AttachmentsPanel
                entityType="asset"
                entityId={id}
                canWrite={can('attachment:write') && !archived}
                pictureId={value.image_attachment_id}
              />
              <CustodyPhotosSection assetId={id} />
            </div>
          ) : (
            <p className="text-base text-muted">{t('files.noAccess')}</p>
          )}
        </TabsContent>
      </Tabs>

      <MarkLostDialog
        open={lifecycle === 'mark_lost'}
        onOpenChange={(next) => !next && setLifecycle(null)}
        asset={value}
        etag={etag}
      />
      <MarkFoundDialog
        open={lifecycle === 'mark_found'}
        onOpenChange={(next) => !next && setLifecycle(null)}
        asset={value}
        etag={etag}
      />
      <DisposeDialog
        open={lifecycle === 'dispose'}
        onOpenChange={(next) => !next && setLifecycle(null)}
        assets={[value]}
        etag={etag}
      />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={t('assetView.archiveTitle', { tag: value.asset_tag })}
        description={t('assetView.archiveDescription')}
        confirmLabel={t('common.archive')}
        destructive
        onConfirm={async () => {
          await assetsApi.archive(id, etag);
          await refresh();
          toast({ variant: 'success', title: t('assetView.archived') });
        }}
      />
    </>
  );
}
