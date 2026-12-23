'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Copy,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Pencil,
  Plus,
  Repeat,
  TriangleAlert,
  UserMinus,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { DetailCard } from '@/components/detail/detail-card';
import { DetailColumns } from '@/components/detail/detail-columns';
import { DetailList, type DetailRow } from '@/components/detail/detail-list';
import { MoreMenu } from '@/components/detail/more-menu';
import { ExpiryBadge } from '@/components/licenses/license-parts';
import { LicenseFormDialog, useLicenseCategories } from '@/components/licenses/license-form-dialog';
import { AssignSeatDialog, UnassignSeatDialog } from '@/components/licenses/seat-dialogs';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { copyText } from '@/lib/clipboard';
import { uiErrorText } from '@/lib/error-text';
import { licensesApi, type License, type LicenseSeat } from '@/lib/licenses/api';
import { moneyMajor } from '@/lib/money';
import { useLookups } from '@/lib/registry/queries';
import type { Versioned } from '@/lib/registry/types';
import { routes } from '@/lib/routes';

/** One licence (M5-LIC-04) on `/licenses/view?id=` (ADR-0002). */
export function LicenseView() {
  const { t } = useI18n();
  const id = useSearchParams().get('id');
  if (!id) {
    return (
      <>
        <PageTitle title={t('licenseView.title')} />
        <EmptyState
          headingLevel="h1"
          icon={KeyRound}
          title={t('licenseView.noneSelected')}
          description={t('licenseView.noneSelectedHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.licenses}>{t('licenseView.backToList')}</Link>
            </Button>
          }
        />
      </>
    );
  }
  return <LicenseItemView id={id} />;
}

function LicenseItemView({ id }: { id: string }) {
  const { t, formatDate, formatCurrency } = useI18n();
  const router = useRouter();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const lookups = useLookups();
  const categories = useLicenseCategories();
  const [editing, setEditing] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [reassigning, setReassigning] = useState<LicenseSeat | null>(null);
  const [freeing, setFreeing] = useState<LicenseSeat | null>(null);
  const [seatTab, setSeatTab] = useState('active');

  const item = useQuery<Versioned<License>>({
    queryKey: ['licenses', 'one', id],
    queryFn: () => licensesApi.get(id),
    retry: false,
  });

  if (item.isLoading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <PageTitle title={t('licenseView.title')} />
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
        <PageTitle title={t('licenseView.notFoundTitle')} />
        <EmptyState
          headingLevel="h1"
          icon={KeyRound}
          title={<span data-testid="license-not-found">{t('licenseView.notFoundTitle')}</span>}
          description={t('licenseView.notFoundHint')}
          actions={
            <Button asChild variant="primary">
              <Link href={routes.licenses}>{t('licenseView.backToList')}</Link>
            </Button>
          }
        />
      </>
    ) : (
      <Banner
        tone="danger"
        title={t('licenseView.loadFailed')}
        action={<Button onClick={() => void item.refetch()}>{t('common.retry')}</Button>}
      >
        {t(ui.messageKey)}
      </Banner>
    );
  }

  const { value, etag } = item.data;
  const archived = !!value.archived_at;
  const manage = can('license:manage') && !archived;
  const dateText = (d: string | null | undefined) =>
    d ? formatDate(`${d}T00:00:00Z`, { timeZone: 'UTC' }) : '';

  // the expiry badge is in the header: the row gives the date only (nothing twice)
  const detailRows: DetailRow[] = [
    {
      label: t('licenseView.details.publisher'),
      value: lookups.manufacturerById.get(value.manufacturer_id ?? '')?.name ?? '',
    },
    {
      label: t('licenseView.details.vendor'),
      value: lookups.vendorById.get(value.vendor_id ?? '')?.name ?? '',
    },
    {
      label: t('licenseView.details.category'),
      value: categories.data?.find((c) => c.id === value.category_id)?.name ?? '',
    },
    {
      label: t('licenseView.details.expirationDate'),
      value: value.expiration_date ? dateText(value.expiration_date) : t('licenses.perpetual'),
    },
    { label: t('licenseView.details.orderNumber'), value: value.order_number ?? '' },
    { label: t('licenseView.details.purchaseDate'), value: dateText(value.purchase_date) },
    {
      label: t('licenseView.details.purchaseCost'),
      value: value.purchase_cost
        ? formatCurrency(moneyMajor(value.purchase_cost), value.purchase_cost.currency)
        : '',
    },
    { label: t('licenseView.details.licensedTo'), value: value.licensed_to ?? '' },
    { label: t('licenseView.details.notes'), value: value.notes ?? '' },
    { label: t('licenseView.details.key'), value: <KeyReveal license={value} /> },
  ];

  return (
    <>
      <PageTitle title={value.name} />
      <PageHeader
        title={value.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ExpiryBadge license={value} />
            {archived ? <Badge tone="warning">{t('licenseView.archivedBadge')}</Badge> : null}
          </span>
        }
        actions={
          <>
            {manage ? (
              <Button variant="primary" onClick={() => setAssigning(true)}>
                <Plus aria-hidden className="size-4" />
                {t('licenseView.seats.assign')}
              </Button>
            ) : null}
            {manage ? (
              <Button onClick={() => setEditing(true)}>
                <Pencil aria-hidden className="size-4" />
                {t('common.edit')}
              </Button>
            ) : null}
            {/* 2026-12-23 layout: Archive is the menu's only item, so it stays a button */}
            <MoreMenu
              testId="license-more"
              entries={
                manage
                  ? [
                      {
                        id: 'archive',
                        label: t('licenseView.archive'),
                        icon: Archive,
                        danger: true,
                        onSelect: () => setArchiveOpen(true),
                      },
                    ]
                  : []
              }
            />
          </>
        }
      />

      {/* 2026-12-23 layout: the seats (how many are used, then who holds them) in the main
          column, the licence's details beside it */}
      <DetailColumns
        testId="license-overview"
        main={
          <DetailCard
            title={t('licenseView.seats.heading')}
            icon={KeyRound}
            testId="license-seats-card"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-2xl font-semibold" data-testid="license-seat-summary">
                {t('licenseView.seatsUsed', { used: value.seats_used, count: value.seats })}
              </p>
              {value.over_assigned ? (
                <Badge tone="danger" icon={TriangleAlert}>
                  {t('licenses.overAssigned')}
                </Badge>
              ) : null}
            </div>
            {value.over_assigned ? (
              <Banner tone="warning">
                <span data-testid="over-assigned-banner">
                  {t('licenseView.overAssignedBanner', {
                    inUse: t('licenseView.seatsInUse', { count: value.seats_used }),
                    total: value.seats,
                    free: t('licenseView.freeSeats', { count: value.seats_used - value.seats }),
                  })}
                </span>
              </Banner>
            ) : null}
            <Tabs value={seatTab} onValueChange={setSeatTab}>
              <TabsList aria-label={t('licenseView.seats.tabsLabel')}>
                <TabsTrigger value="active">{t('licenseView.seats.active')}</TabsTrigger>
                <TabsTrigger value="all">{t('licenseView.seats.history')}</TabsTrigger>
              </TabsList>
              <TabsContent value="active">
                <SeatsList
                  licenseId={id}
                  state="active"
                  manage={manage}
                  onFree={setFreeing}
                  onReassign={setReassigning}
                />
              </TabsContent>
              <TabsContent value="all">
                <SeatsList licenseId={id} state="all" manage={false} />
              </TabsContent>
            </Tabs>
          </DetailCard>
        }
        side={[
          <DetailCard
            key="details"
            title={t('licenseView.details.heading')}
            icon={FileText}
            testId="license-details-card"
          >
            <DetailList rows={detailRows} />
          </DetailCard>,
        ]}
      />

      <LicenseFormDialog open={editing} onOpenChange={setEditing} license={value} etag={etag} />
      <AssignSeatDialog open={assigning} onOpenChange={setAssigning} license={value} />
      <AssignSeatDialog
        open={reassigning !== null}
        onOpenChange={(open) => !open && setReassigning(null)}
        license={value}
        seat={reassigning}
      />
      <UnassignSeatDialog
        open={freeing !== null}
        onOpenChange={(open) => !open && setFreeing(null)}
        license={value}
        seat={freeing}
      />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={t('licenseView.archiveTitle', { name: value.name })}
        description={t('licenseView.archiveDescription')}
        confirmLabel={t('licenseView.archive')}
        destructive
        onConfirm={async () => {
          await licensesApi.archive(id, etag);
          await client.invalidateQueries({ queryKey: ['licenses'] });
          toast({ variant: 'success', title: t('licenseView.archived', { name: value.name }) });
          router.push(routes.licenses);
        }}
      />
    </>
  );
}

/**
 * "Show key" (`license:reveal` only): asks the API each time (the call is audited) and keeps the
 * key in this component's state only, never in the query cache; hidden again on "Hide".
 */
function KeyReveal({ license }: { license: License }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  if (!license.has_key) return <span className="text-muted">{t('licenses.noKey')}</span>;
  if (!can('license:reveal')) return <span>{t('licenses.hasKey')}</span>;
  if (key !== undefined) {
    return (
      <div className="flex flex-col gap-2">
        {key ? (
          <span className="flex flex-wrap items-center gap-2">
            <code
              aria-label={t('licenseView.key.label')}
              data-testid="license-key"
              className="rounded-sm bg-sunken px-2 py-1 font-tag break-all"
            >
              {key}
            </code>
            <Button
              size="sm"
              onClick={() =>
                void copyText(key).then(
                  (ok) => ok && toast({ variant: 'success', title: t('licenseView.key.copied') }),
                )
              }
            >
              <Copy aria-hidden className="size-4" />
              {t('licenseView.key.copy')}
            </Button>
            <Button size="sm" onClick={() => setKey(undefined)}>
              <EyeOff aria-hidden className="size-4" />
              {t('licenseView.key.hide')}
            </Button>
          </span>
        ) : (
          <span className="text-muted">{t('licenseView.key.none')}</span>
        )}
        <span className="text-sm text-muted">{t('licenseView.key.recorded')}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button
          size="sm"
          loading={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            licensesApi
              .revealKey(license.id)
              .then(setKey)
              .catch((err: unknown) => setError(getApi().toUiError(err)))
              .finally(() => setBusy(false));
          }}
        >
          <Eye aria-hidden className="size-4" />
          {t('licenseView.key.show')}
        </Button>
      </div>
      {error ? <span className="text-sm text-danger-text">{uiErrorText(t, error)}</span> : null}
    </div>
  );
}

function SeatsList({
  licenseId,
  state,
  manage,
  onFree,
  onReassign,
}: {
  licenseId: string;
  state: 'active' | 'all';
  manage: boolean;
  onFree?: (seat: LicenseSeat) => void;
  onReassign?: (seat: LicenseSeat) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const query = useInfiniteQuery({
    queryKey: ['licenses', 'seats', licenseId, state],
    queryFn: ({ pageParam }) =>
      licensesApi.seats(licenseId, {
        state,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
  });
  const rows = query.data?.pages.flatMap((page) => page.data) ?? [];
  if (query.isLoading) return <Skeleton className="h-24 w-full max-w-3xl" />;
  if (query.error) return <Banner tone="danger">{t('licenseView.seats.loadFailed')}</Banner>;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={KeyRound}
        title={
          state === 'active' ? t('licenseView.seats.none') : t('licenseView.seats.historyNone')
        }
        description={state === 'active' ? t('licenseView.seats.noneHint') : undefined}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[36rem] text-start text-base">
          <caption className="sr-only">{t('licenseView.seats.label')}</caption>
          <thead>
            <tr className="border-b border-border text-sm text-muted">
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('licenseView.seats.holder')}
              </th>
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('licenseView.seats.since')}
              </th>
              {state === 'all' ? (
                <th scope="col" className="py-2 pe-4 font-medium">
                  {t('licenseView.seats.until')}
                </th>
              ) : null}
              <th scope="col" className="py-2 pe-4 font-medium">
                {t('licenseView.seats.note')}
              </th>
              <th scope="col" className="py-2 font-medium">
                <span className="sr-only">{t('common.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((seat) => (
              <tr key={seat.id} className="border-b border-border last:border-b-0">
                <th scope="row" className="py-2 pe-4 font-normal">
                  <Link
                    href={
                      seat.person_id
                        ? routes.personView(seat.person_id)
                        : routes.assetView(seat.asset_id ?? '')
                    }
                    className="rounded-sm text-primary-text underline underline-offset-2"
                  >
                    {seat.holder_name}
                  </Link>{' '}
                  <span className="text-sm text-muted">
                    {seat.person_id ? t('licenseView.seats.person') : t('licenseView.seats.asset')}
                  </span>
                </th>
                <td className="py-2 pe-4 whitespace-nowrap">{formatDateTime(seat.assigned_at)}</td>
                {state === 'all' ? (
                  <td className="py-2 pe-4 whitespace-nowrap">
                    {seat.unassigned_at ? formatDateTime(seat.unassigned_at) : ''}
                  </td>
                ) : null}
                <td className="py-2 pe-4">{seat.unassign_note ?? seat.note ?? ''}</td>
                <td className="py-2 text-end whitespace-nowrap">
                  {manage && seat.active ? (
                    <span className="inline-flex gap-1.5">
                      <Button
                        size="sm"
                        aria-label={t('licenseView.seats.reassignNamed', {
                          name: seat.holder_name,
                        })}
                        onClick={() => onReassign?.(seat)}
                      >
                        <Repeat aria-hidden className="size-4" />
                        {t('licenseView.seats.reassign')}
                      </Button>
                      <Button
                        size="sm"
                        aria-label={t('licenseView.seats.unassignNamed', {
                          name: seat.holder_name,
                        })}
                        onClick={() => onFree?.(seat)}
                      >
                        <UserMinus aria-hidden className="size-4" />
                        {t('licenseView.seats.unassign')}
                      </Button>
                    </span>
                  ) : !seat.active ? (
                    <span className="text-sm text-muted">{t('licenseView.seats.freed')}</span>
                  ) : null}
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
            {t('licenseView.seats.loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
