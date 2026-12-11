'use client';

import { Filter, LifeBuoy, Mail } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { operatorApi, toOperatorError, type OperatorOrganisation } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import {
  EMPTY_SUPPORT_REQUESTS_VIEW,
  hasSupportRequestFilters,
  operatorSupportRequestsApi,
  SUPPORT_REQUEST_CATEGORIES,
  supportRequestsParamsFromView,
  supportRequestsQuery,
  supportRequestsViewFromParams,
  type OperatorSupportRequest,
  type SupportRequestCategory,
  type SupportRequestsView,
} from '@/lib/operator/support-requests';
import { routes } from '@/lib/routes';

const PAGE_SIZE = 25;
const ANY = '__any';

const CATEGORY_TONE: Record<SupportRequestCategory, NonNullable<BadgeProps['tone']>> = {
  question: 'info',
  problem: 'warning',
  billing: 'primary',
  other: 'neutral',
};

/**
 * Operator console -> Support requests (M6-TOPS-06 follow-up, ED-83): the Contact support messages of every
 * organisation, newest first, "Load more" through the cursor: the reference, when it was received, the organisation
 * (a link to its row in Organisations), the person, the subject and the start of the message; a drawer with the
 * whole message, the person's roles, the app version and the browser. Filters by organisation, subject and dates,
 * kept in the address. Read only: replying is an email to the person (the support mailbox has the same message).
 */
export function OperatorSupportRequestsScreen() {
  const { t, formatDateTime } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { ended } = useOperatorSession();
  const [view, setView] = useState<SupportRequestsView>(() =>
    supportRequestsViewFromParams(params),
  );
  const [rows, setRows] = useState<OperatorSupportRequest[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState<OperatorSupportRequest | null>(null);
  const [organisations, setOrganisations] = useState<OperatorOrganisation[]>([]);
  const [listsLoading, setListsLoading] = useState(true);

  // the address follows the filters (replace: Back leaves the page as it was)
  const address = supportRequestsParamsFromView(view).toString();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).toString() === address) return;
    const base = routes.operatorSupportRequests();
    router.replace(address ? `${base}?${address}` : base, { scroll: false });
  }, [address, router]);

  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;
  const query = useMemo(() => supportRequestsQuery(view), [view]);
  const key = `${JSON.stringify(query)}|${reload}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = !badRange && loadedKey !== key;

  const fail = useCallback(
    (err: unknown) => {
      if (toOperatorError(err).status === 401) ended();
      else setFailed(true);
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .organisations(undefined, controller.signal)
      .then(setOrganisations)
      .catch(() => {
        // the filter still works by what the address says; the page's own load reports a failure
      })
      .finally(() => {
        if (!controller.signal.aborted) setListsLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (badRange) return;
    const controller = new AbortController();
    operatorSupportRequestsApi
      .list({ limit: PAGE_SIZE, ...query }, controller.signal)
      .then((page) => {
        setRows(page.data);
        setCursor(page.page.has_more ? page.page.next_cursor : null);
        setFailed(false);
        setLoadedKey(key);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setRows(null);
        setLoadedKey(key);
        fail(err);
      });
    return () => controller.abort();
  }, [query, key, badRange, fail]);

  const update = (patch: Partial<SupportRequestsView>) => setView((v) => ({ ...v, ...patch }));

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await operatorSupportRequestsApi.list({ limit: PAGE_SIZE, cursor, ...query });
      setRows((current) => [...(current ?? []), ...page.data]);
      setCursor(page.page.has_more ? page.page.next_cursor : null);
    } catch (err) {
      fail(err);
    } finally {
      setLoadingMore(false);
    }
  };

  const category = (value: SupportRequestCategory) =>
    t(`operatorSupportRequests.categories.${value}`);

  const columns = useMemo<DataTableColumn<OperatorSupportRequest>[]>(
    () => [
      {
        id: 'received',
        header: t('operatorSupportRequests.columns.received'),
        cell: (r) => (
          <span className="flex flex-col py-1">
            <time dateTime={r.received_at}>{formatDateTime(r.received_at)}</time>
            <span className="font-mono text-xs text-muted">{r.reference}</span>
          </span>
        ),
      },
      {
        id: 'organisation',
        header: t('operatorSupportRequests.columns.organisation'),
        maxWidth: '12rem',
        cell: (r) => (
          <Link
            href={routes.operatorOrganisations(r.organisation.slug)}
            className="text-primary-text underline underline-offset-2"
            onClick={(e) => e.stopPropagation()}
          >
            {r.organisation.name}
          </Link>
        ),
      },
      {
        id: 'person',
        header: t('operatorSupportRequests.columns.person'),
        cell: (r) => (
          <span className="flex max-w-56 flex-col py-1">
            <span className="truncate">{r.person.name}</span>
            <span className="truncate text-xs text-muted">
              {r.person.email}
              {r.person.roles ? ` · ${r.person.roles}` : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'category',
        header: t('operatorSupportRequests.columns.category'),
        cell: (r) => <Badge tone={CATEGORY_TONE[r.category]}>{category(r.category)}</Badge>,
      },
      {
        id: 'message',
        header: t('operatorSupportRequests.columns.message'),
        hideBelow: 'wide',
        cell: (r) => (
          <span className="line-clamp-2 block max-w-md min-w-48 whitespace-normal text-muted">
            {r.message}
          </span>
        ),
      },
      {
        id: 'open',
        header: t('operatorSupportRequests.open'),
        srOnlyHeader: true,
        cell: (r) => (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('operatorSupportRequests.openLabel', {
              reference: r.reference,
              organisation: r.organisation.name,
            })}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(r);
            }}
          >
            {t('operatorSupportRequests.open')}
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- category() reads t
    [t, formatDateTime],
  );

  const filtered = hasSupportRequestFilters(view);

  return (
    <>
      <PageTitle title={t('operatorSupportRequests.title')} />
      <PageHeader
        title={t('operatorSupportRequests.title')}
        description={t('operatorSupportRequests.description')}
      />
      <SupportRequestFilters
        view={view}
        organisations={organisations}
        loadingLists={listsLoading}
        onChange={update}
      />
      {failed && !loading && !rows ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operatorSupportRequests.loadFailed')}
        </Banner>
      ) : (
        <>
          <DataTable
            label={t('operatorSupportRequests.tableLabel')}
            columns={columns}
            rows={loading || badRange ? [] : (rows ?? [])}
            getRowId={(r) => r.id}
            getRowLabel={(r) =>
              t('operatorSupportRequests.openLabel', {
                reference: r.reference,
                organisation: r.organisation.name,
              })
            }
            onRowClick={setOpen}
            loading={loading}
            empty={
              <EmptyState
                icon={LifeBuoy}
                title={t('operatorSupportRequests.emptyTitle')}
                description={
                  filtered
                    ? t('operatorSupportRequests.emptyFiltered')
                    : t('operatorSupportRequests.emptyDescription')
                }
              />
            }
          />
          {cursor && !loading ? (
            <div className="mt-4 flex justify-center">
              <Button loading={loadingMore} onClick={() => void loadMore()}>
                {t('operatorSupportRequests.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <SupportRequestDrawer
        request={open}
        onClose={() => setOpen(null)}
        onOnlyOrganisation={(id) => {
          setOpen(null);
          update({ organisation: id });
        }}
      />
    </>
  );
}

/** The filters: organisation, subject and the days received (UTC, both inclusive). */
function SupportRequestFilters({
  view,
  organisations,
  loadingLists,
  onChange,
}: {
  view: SupportRequestsView;
  organisations: OperatorOrganisation[];
  loadingLists: boolean;
  onChange: (patch: Partial<SupportRequestsView>) => void;
}) {
  const { t } = useI18n();
  const organisationOptions = useMemo(
    () => organisations.map((o) => ({ value: o.id, label: o.name, description: o.slug })),
    [organisations],
  );
  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;
  return (
    <section
      aria-label={t('operatorSupportRequests.filters.heading')}
      className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-sr-organisation" className="text-sm font-medium">
            {t('operatorSupportRequests.filters.organisation')}
          </label>
          <Combobox
            id="op-sr-organisation"
            options={organisationOptions}
            value={view.organisation || null}
            loading={loadingLists}
            placeholder={t('operatorSupportRequests.filters.organisationPlaceholder')}
            emptyText={t('operatorSupportRequests.filters.organisationEmpty')}
            loadingText={t('common.loading')}
            clearLabel={t('operatorSupportRequests.filters.clearOrganisation')}
            onValueChange={(next) => onChange({ organisation: next ?? '' })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="op-sr-category" className="text-sm font-medium">
            {t('operatorSupportRequests.filters.category')}
          </label>
          <Select
            id="op-sr-category"
            value={view.category || ANY}
            onValueChange={(next) =>
              onChange({ category: next === ANY ? '' : (next as SupportRequestCategory) })
            }
            options={[
              { value: ANY, label: t('operatorSupportRequests.filters.anyCategory') },
              ...SUPPORT_REQUEST_CATEGORIES.map((value) => ({
                value,
                label: t(`operatorSupportRequests.categories.${value}`),
              })),
            ]}
          />
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="op-sr-from" className="text-sm font-medium">
              {t('operatorSupportRequests.filters.from')}
            </label>
            <Input
              id="op-sr-from"
              type="date"
              value={view.from}
              max={view.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor="op-sr-to" className="text-sm font-medium">
              {t('operatorSupportRequests.filters.to')}
            </label>
            <Input
              id="op-sr-to"
              type="date"
              value={view.to}
              min={view.from || undefined}
              invalid={badRange}
              aria-describedby={badRange ? 'op-sr-range-error' : undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </div>
        </div>
      </div>
      {badRange ? (
        <p id="op-sr-range-error" className="text-sm text-danger-text">
          {t('operatorSupportRequests.filters.toBeforeFrom')}
        </p>
      ) : null}
      {hasSupportRequestFilters(view) ? (
        <div>
          <Button size="sm" variant="link" onClick={() => onChange(EMPTY_SUPPORT_REQUESTS_VIEW)}>
            {t('operatorSupportRequests.filters.clear')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'flex flex-col gap-0.5 sm:col-span-2' : 'flex flex-col gap-0.5'}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-base break-words">{children}</dd>
    </div>
  );
}

/** One support request in full: who, where from, when, and the whole message as written. */
function SupportRequestDrawer({
  request,
  onClose,
  onOnlyOrganisation,
}: {
  request: OperatorSupportRequest | null;
  onClose: () => void;
  onOnlyOrganisation: (organisationId: string) => void;
}) {
  const { t, formatDateTime } = useI18n();
  const notGiven = (
    <span className="text-muted">{t('operatorSupportRequests.drawer.notGiven')}</span>
  );
  return (
    <Drawer open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent aria-describedby={undefined} data-testid="op-sr-drawer">
        {request ? (
          <>
            <DrawerHeader>
              <DrawerTitle>{request.reference}</DrawerTitle>
              <DrawerDescription>
                {t(`operatorSupportRequests.categories.${request.category}`)} ·{' '}
                {request.organisation.name}
              </DrawerDescription>
            </DrawerHeader>
            <DrawerBody className="flex flex-col gap-5">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Fact label={t('operatorSupportRequests.drawer.received')}>
                  {formatDateTime(request.received_at, { timeStyle: 'medium' })}
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.category')}>
                  <Badge tone={CATEGORY_TONE[request.category]}>
                    {t(`operatorSupportRequests.categories.${request.category}`)}
                  </Badge>
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.organisation')}>
                  <Link
                    href={routes.operatorOrganisations(request.organisation.slug)}
                    className="text-primary-text underline underline-offset-2"
                    aria-label={t('operatorSupportRequests.drawer.openOrganisation', {
                      name: request.organisation.name,
                    })}
                  >
                    {request.organisation.name}
                  </Link>
                  <span className="block font-mono text-sm text-muted">
                    {request.organisation.slug}
                  </span>
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.person')}>
                  {request.person.name}
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.email')}>
                  <a
                    href={`mailto:${request.person.email}`}
                    className="text-primary-text underline underline-offset-2"
                  >
                    {request.person.email}
                  </a>
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.roles')}>
                  {request.person.roles || (
                    <span className="text-muted">{t('operatorSupportRequests.noRole')}</span>
                  )}
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.appVersion')}>
                  {request.app_version ?? notGiven}
                </Fact>
                <Fact label={t('operatorSupportRequests.drawer.userAgent')} wide>
                  <span className="text-sm">{request.user_agent ?? notGiven}</span>
                </Fact>
              </dl>
              <section aria-labelledby="op-sr-message" className="flex flex-col gap-2">
                <h3 id="op-sr-message" className="text-base font-semibold">
                  {t('operatorSupportRequests.drawer.message')}
                </h3>
                <p
                  className="rounded-md border border-border bg-sunken p-3 text-base break-words whitespace-pre-wrap"
                  data-testid="op-sr-message"
                >
                  {request.message}
                </p>
              </section>
            </DrawerBody>
            <DrawerFooter>
              <Button onClick={() => onOnlyOrganisation(request.organisation.id)}>
                <Filter aria-hidden className="size-4" />
                {t('operatorSupportRequests.drawer.onlyThisOrganisation')}
              </Button>
              <Button asChild variant="primary">
                <a
                  href={`mailto:${request.person.email}?subject=${encodeURIComponent(`[${request.reference}]`)}`}
                >
                  <Mail aria-hidden className="size-4" />
                  {t('operatorSupportRequests.drawer.replyByEmail')}
                </a>
              </Button>
            </DrawerFooter>
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
