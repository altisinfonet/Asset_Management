'use client';

import {
  Building2,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CirclePause,
  Hourglass,
  MoreHorizontal,
  Plus,
  Scale,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import { DataTable, type DataTableColumn, type SortState } from '@/components/ui/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { formatPrice } from '@/lib/money';
import { operatorApi, toOperatorError, type OperatorOrganisation } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { routes } from '@/lib/routes';
import { countryName } from '@/lib/country';
import { UsageCell } from '@/components/operator/usage-cell';
import { OrganisationFilterBar } from './organisation-filter-bar';
import {
  apiQuery,
  DEFAULT_SORT,
  filtersFromParams,
  isFiltered,
  NO_FILTERS,
  paramsFromFilters,
  sameFilters,
  type OrganisationFilters,
  type SortKey,
} from './organisation-filters';
import { DemoResetDialog } from './demo-reset-dialog';
import { LifecycleDialog, type LifecycleMode } from './lifecycle-dialog';
import { PaymentsDialog } from './payments-dialog';
import { PlanDialog } from './plan-dialog';
// M6-TOPS-04 (ED-82): the support console (grant status and Start support session)
import { useSupportGrants, type OperatorSupportGrant } from '@/lib/operator/support';
import {
  SupportGrantCell,
  SupportSessionDialog,
  type SupportTarget,
} from './support-session-dialog';

type Status = OperatorOrganisation['status'];

/** The table's sortable columns and the API sort key of each. */
const SORT_COLUMNS: Record<string, SortKey> = {
  name: 'name',
  assets: 'active_assets',
  users: 'users',
  created: 'created_at',
  // M6-TOPS-03 (ED-96): the Usage column sorts by the requests of the last 24 hours
  usage: 'requests_24h',
};

const STATUS_STYLE: Record<Status, { tone: 'success' | 'danger' | 'warning'; icon: LucideIcon }> = {
  active: { tone: 'success', icon: CircleCheck },
  suspended: { tone: 'danger', icon: CirclePause },
  pending_deletion: { tone: 'warning', icon: Hourglass },
};

/**
 * Operator console -> Organisations (M4-TOPS-01): every organisation with its plan and counts only
 * (never tenant data), a debounced search on name, slug and owner email, the filters and the sort
 * (0.6.7, founder 2026-12-11: server-side, kept in the address so a filtered list can be bookmarked
 * and Back returns to the previous filters), pages of 50, "New organisation" (creates it and
 * invites the first owner), and per row one Actions menu: Start support session... while a support
 * access grant is in force (ED-82), resend the owner's invitation while it is pending, the plan,
 * the organisation's operator audit log, suspend or reactivate (with a confirmation), and
 * (M6-TOPS-02, ED-94) cancel organisation / undo cancel and the legal hold.
 */
export function OrganisationsScreen() {
  const { t, formatNumber, formatDate, locale } = useI18n();
  const { toast } = useToast();
  const { ended } = useOperatorSession();
  const router = useRouter();
  const params = useSearchParams();
  const address = params.toString();
  // The address is where the filters live; this state follows it (a link, Back) and leads it (a change here).
  const [filters, setFilters] = useState<OrganisationFilters>(() => filtersFromParams(params));
  const [search, setSearch] = useState(filters.q);
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<{ next: string | null; total: number | null }>({
    next: null,
    total: null,
  });
  const [rows, setRows] = useState<OperatorOrganisation[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);
  const [changing, setChanging] = useState<OperatorOrganisation | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  // M6-TOPS-02 (ED-94): Cancel organisation..., Undo cancel..., Legal hold..., Lift legal hold...
  const [lifecycle, setLifecycle] = useState<{
    organisation: OperatorOrganisation;
    mode: LifecycleMode;
  } | null>(null);
  // M6-BILL-05 (ED-77): the Plan action
  const [planOf, setPlanOf] = useState<OperatorOrganisation | null>(null);
  // ED-110: Reset demo data of the sales demo organisation
  const [demoResetOf, setDemoResetOf] = useState<OperatorOrganisation | null>(null);
  /** 0.7.2: Payments... (the paid payments and Refund...). */
  const [paymentsOf, setPaymentsOf] = useState<OperatorOrganisation | null>(null);
  // M6-TOPS-04 (ED-82): the support access grants in force, and the organisation a session starts in
  const grants = useSupportGrants(reload);
  const [supportOf, setSupportOf] = useState<{
    organisation: SupportTarget;
    grant: OperatorSupportGrant;
  } | null>(null);

  /** A 401 means the operator session ended: back to the sign-in. Returns whether it was one. */
  const sessionEnded = useCallback(
    (ui: UiError) => {
      if (ui.status !== 401) return false;
      ended();
      return true;
    },
    [ended],
  );

  /** New filters: a new first page, and a new step in the history (`push`) or the same one (`replace`). */
  const commit = useCallback(
    (current: OrganisationFilters, next: OrganisationFilters, mode: 'push' | 'replace') => {
      if (sameFilters(next, current)) return;
      setFilters(next);
      setCursors([]);
      const query = paramsFromFilters(next).toString();
      router[mode](query ? `${routes.operator}?${query}` : routes.operator, { scroll: false });
    },
    [router],
  );
  const apply = (next: OrganisationFilters) => commit(filters, next, 'push');

  // The search box, after a pause: the same history step (typing is not a step to go Back to).
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = filters;
  }, [filters]);
  const searchTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(searchTimer.current), []);
  const changeSearch = (text: string) => {
    setSearch(text);
    window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => {
      commit(latest.current, { ...latest.current, q: text.trim().slice(0, 200) }, 'replace');
    }, 300);
  };

  // Back, Forward or a link changed the address: the list follows it (adjusted while rendering).
  const [seenAddress, setSeenAddress] = useState(address);
  if (address !== seenAddress) {
    setSeenAddress(address);
    const fromAddress = filtersFromParams(new URLSearchParams(address));
    if (!sameFilters(filters, fromAddress)) {
      setFilters(fromAddress);
      setCursors([]);
      setSearch(fromAddress.q);
    }
  }

  const update = (patch: Partial<OrganisationFilters>) => apply({ ...filters, ...patch });
  const clear = () => {
    window.clearTimeout(searchTimer.current);
    setSearch('');
    apply({ ...NO_FILTERS, sort: filters.sort });
  };

  const cursor = cursors[cursors.length - 1];
  const queryKey = JSON.stringify(apiQuery(filters, cursor));
  useEffect(() => {
    // The previous rows stay on screen while a new page loads.
    const controller = new AbortController();
    operatorApi
      .organisationList(JSON.parse(queryKey) as ReturnType<typeof apiQuery>, controller.signal)
      .then((list) => {
        setRows(list.data);
        setPage({ next: list.page.next_cursor, total: list.page.total ?? null });
        setLoadError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setLoadError(true);
      });
    return () => controller.abort();
  }, [queryKey, reload, sessionEnded]);

  const replaceRow = (updated: OperatorOrganisation) =>
    setRows((current) => current?.map((r) => (r.id === updated.id ? updated : r)) ?? current);

  const resend = useCallback(
    async (org: OperatorOrganisation) => {
      setResending(org.id);
      try {
        await operatorApi.resendInvitation(org.id);
        toast({
          variant: 'success',
          title: t('operator.organisations.resent', { email: org.owner_email ?? '' }),
        });
      } catch (err) {
        const ui = toOperatorError(err);
        if (!sessionEnded(ui)) {
          toast({ variant: 'danger', title: uiErrorText(t, ui), requestId: ui.requestId });
        }
      } finally {
        setResending(null);
      }
    },
    [t, toast, sessionEnded],
  );

  const columns = useMemo<DataTableColumn<OperatorOrganisation>[]>(
    () => [
      {
        id: 'name',
        header: t('operator.organisations.columns.name'),
        sticky: true,
        sortable: true,
        // the status in the name cell (founder 2026-12-11: the table fits a laptop screen without scrolling), at
        // the cell's right edge so the badges line up whatever the name's length (founder 2026-12-14)
        cell: (row) => {
          const style = STATUS_STYLE[row.status];
          return (
            <span className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                {/* the Demo badge right after the name, seen first (founder 2026-12-24) */}
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <span className="font-medium">{row.name}</span>
                  {row.demo === 'sales_demo' ? (
                    <Badge tone="info" data-testid={`demo-${row.slug}`}>
                      {t('operator.organisations.demo.badge')}
                    </Badge>
                  ) : null}
                </span>
                <span className="font-tag text-sm text-muted">{row.slug}</span>
                {row.cancellation ? (
                  <span className="text-sm text-danger-text" data-testid={`cancelled-${row.slug}`}>
                    {row.legal_hold
                      ? t('operator.organisations.lifecycle.cancelledHeld')
                      : t('operator.organisations.lifecycle.cancelledUntil', {
                          date: formatDate(row.cancellation.purge_after),
                        })}
                  </span>
                ) : null}
                {row.legal_hold ? (
                  <Badge
                    tone="info"
                    icon={Scale}
                    className="mt-1 self-start"
                    data-testid={`legal-hold-${row.slug}`}
                  >
                    {t('operator.organisations.lifecycle.legalHold')}
                  </Badge>
                ) : null}
              </span>
              <Badge
                tone={style.tone}
                icon={style.icon}
                className="shrink-0"
                data-testid={`status-${row.slug}`}
              >
                {t(`operator.organisations.status.${row.status}`)}
              </Badge>
            </span>
          );
        },
      },
      {
        // [ORG-INTL] ED-86: the organisation's country, and who pays when it is elsewhere (or not entered yet)
        id: 'country',
        header: t('orgIntl.operator.column'),
        cell: (row) => (
          <span className="flex flex-col" data-testid={`country-${row.slug}`}>
            {row.country ? (
              <span>{countryName(row.country, locale)}</span>
            ) : (
              <span className="text-muted">{t('orgIntl.operator.notCounted')}</span>
            )}
            {row.paying_country === null ? (
              <span className="text-sm text-muted">{t('orgIntl.operator.noBilling')}</span>
            ) : row.paying_country !== row.country ? (
              <span className="text-sm text-muted">
                {t('orgIntl.operator.paidFrom', {
                  country: countryName(row.paying_country, locale),
                })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'plan',
        header: t('operator.organisations.columns.plan'),
        cell: (row) => (
          <span className="flex flex-col" data-testid={`plan-${row.slug}`}>
            <span className="flex items-center gap-1.5">
              {row.plan.name}
              {row.plan.lapsed ? (
                <Badge tone="warning">{t('operatorPlan.lapsedBadge')}</Badge>
              ) : null}
            </span>
            <span className="text-sm text-muted">{t(`plan.paidBy.${row.plan.payment}`)}</span>
            {row.plan.contract_end ? (
              <span className="text-sm text-muted">
                {t('operatorPlan.contractEnds', { date: formatDate(row.plan.contract_end) })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'assets',
        header: t('operator.organisations.columns.assets'),
        align: 'end',
        sortable: true,
        cell: (row) => formatNumber(row.active_assets),
      },
      {
        id: 'users',
        header: t('operator.organisations.columns.users'),
        align: 'end',
        sortable: true,
        cell: (row) => formatNumber(row.users),
      },
      {
        id: 'usage',
        header: t('operatorUsage.column.header'),
        align: 'end',
        sortable: true,
        cell: (row) => <UsageCell organisationId={row.id} name={row.name} usage={row.usage} />,
      },
      {
        id: 'owner',
        header: t('operator.organisations.columns.owner'),
        cell: (row) =>
          row.owner_email ? (
            <span className="flex flex-col">
              <span>{row.owner_email}</span>
              {row.owner_status ? (
                <span className="text-sm text-muted">
                  {t(`operator.organisations.ownerStatus.${row.owner_status}`)}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-muted">{t('operator.organisations.noOwner')}</span>
          ),
      },
      {
        // M4-TOPS-03 (ED-60): the set-up guide and the activation events (timestamps only)
        id: 'activation',
        header: t('operator.organisations.columns.activation'),
        cell: (row) => {
          const a = row.activation;
          const milestones = [
            ['firstAsset', a.first_asset_at],
            ['hundredAssets', a.hundred_assets_at],
            ['firstLabels', a.first_label_printed_at],
          ] as const;
          const reached = milestones.filter(([, at]) => at);
          return (
            <span className="flex flex-col text-sm" data-testid={`activation-${row.slug}`}>
              <span>
                {t('operator.organisations.activation.guide', {
                  status: t(
                    `operator.organisations.activation.guideStatus.${row.setup_guide.status ?? 'unknown'}`,
                  ),
                })}
              </span>
              {reached.length === 0 ? (
                <span className="text-muted">{t('operator.organisations.activation.none')}</span>
              ) : (
                reached.map(([key, at]) => (
                  <span key={key} className="text-muted">
                    {t(`operator.organisations.activation.${key}`, { date: formatDate(at!) })}
                  </span>
                ))
              )}
            </span>
          );
        },
      },
      {
        id: 'created',
        header: t('operator.organisations.columns.created'),
        sortable: true,
        cell: (row) => formatDate(row.created_at),
      },
      {
        id: 'support',
        header: t('support.access.title'),
        cell: (row) => (
          <SupportGrantCell grant={row.status === 'active' ? grants.get(row.id) : undefined} />
        ),
      },
      {
        id: 'actions',
        header: t('operator.organisations.columns.actions'),
        srOnlyHeader: true,
        align: 'end',
        // One row-actions menu (founder 2026-12-11): the separate buttons wrapped into a tall
        // stack once the Support access column made the table wide.
        cell: (row) => {
          // ED-82: Start support session... only while a grant is in force on an active organisation
          const grant = row.status === 'active' ? grants.get(row.id) : undefined;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  icon={MoreHorizontal}
                  label={t('operator.organisations.actions.menuNamed', { name: row.name })}
                  size="icon-sm"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {grant ? (
                  <DropdownMenuItem onSelect={() => setSupportOf({ organisation: row, grant })}>
                    {t('support.operator.startItem')}
                  </DropdownMenuItem>
                ) : null}
                {row.owner_status === 'invited' && row.status === 'active' ? (
                  <DropdownMenuItem
                    disabled={resending === row.id}
                    onSelect={() => void resend(row)}
                  >
                    {t('operator.organisations.actions.resend')}
                  </DropdownMenuItem>
                ) : null}
                {row.demo === 'sales_demo' ? (
                  <DropdownMenuItem onSelect={() => setDemoResetOf(row)}>
                    {t('operator.organisations.demo.resetItem')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => setPlanOf(row)}>
                  {t('operator.organisations.actions.plan')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setPaymentsOf(row)}>
                  {t('operator.organisations.actions.payments')}
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href={routes.operatorAudit(row.id)}>
                    {t('operator.organisations.actions.audit')}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href={routes.operatorUsage(row.id)}>{t('operatorUsage.action')}</Link>
                </DropdownMenuItem>
                {row.status === 'active' ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-danger-text"
                      onSelect={() => setChanging(row)}
                    >
                      {t('operator.organisations.actions.suspendItem')}
                    </DropdownMenuItem>
                  </>
                ) : row.status === 'suspended' && !row.cancellation ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setChanging(row)}>
                      {t('operator.organisations.actions.reactivateItem')}
                    </DropdownMenuItem>
                  </>
                ) : null}
                {/* M6-TOPS-02 (ED-94): cancel / undo cancel and the legal hold, never once the purge runs */}
                {row.status === 'pending_deletion' ? null : (
                  <>
                    {row.status !== 'active' && row.cancellation ? <DropdownMenuSeparator /> : null}
                    {row.cancellation ? (
                      <DropdownMenuItem
                        onSelect={() => setLifecycle({ organisation: row, mode: 'undo' })}
                      >
                        {t('operator.organisations.actions.undoCancelItem')}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        className="text-danger-text"
                        onSelect={() => setLifecycle({ organisation: row, mode: 'cancel' })}
                      >
                        {t('operator.organisations.actions.cancelItem')}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      onSelect={() =>
                        setLifecycle({
                          organisation: row,
                          mode: row.legal_hold ? 'release' : 'hold',
                        })
                      }
                    >
                      {row.legal_hold
                        ? t('operator.organisations.actions.liftHoldItem')
                        : t('operator.organisations.actions.legalHoldItem')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [t, formatNumber, formatDate, locale, resend, resending, grants],
  );

  const searching = isFiltered(filters);
  const sortKey = filters.sort.replace(/^-/, '') as SortKey;
  const sort: SortState = {
    columnId:
      Object.keys(SORT_COLUMNS).find((id) => SORT_COLUMNS[id] === sortKey) ??
      // the other usage sorts (a link from the Usage page) mark the Usage column
      (/_(24h|7d)$/.test(sortKey) ? 'usage' : 'created'),
    direction: filters.sort.startsWith('-') ? 'desc' : 'asc',
  };
  const changeSort = (next: SortState | null) => {
    const key = next ? SORT_COLUMNS[next.columnId] : undefined;
    update({
      sort: key ? (next!.direction === 'desc' ? `-${key}` : key) : DEFAULT_SORT,
    });
  };

  return (
    <>
      <PageTitle title={t('operator.organisations.title')} />
      <PageHeader
        title={t('operator.organisations.title')}
        description={t('operator.organisations.description')}
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden className="size-4" />
            {t('operator.organisations.new')}
          </Button>
        }
      />
      <OrganisationFilterBar
        filters={filters}
        search={search}
        onSearchChange={changeSearch}
        onChange={update}
        onClear={clear}
        total={rows === null ? null : page.total}
      />
      {loadError && !rows ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operator.organisations.loadFailed')}
        </Banner>
      ) : (
        <DataTable
          label={t('operator.organisations.tableLabel')}
          columns={columns}
          rows={rows ?? []}
          getRowId={(row) => row.id}
          sort={sort}
          onSortChange={changeSort}
          loading={rows === null}
          empty={
            <EmptyState
              icon={Building2}
              title={
                searching
                  ? t('operator.organisations.noResultsTitle')
                  : t('operator.organisations.emptyTitle')
              }
              description={
                searching
                  ? t('operator.organisations.noResultsDescription')
                  : t('operator.organisations.emptyDescription')
              }
            />
          }
        />
      )}
      {cursors.length > 0 || page.next ? (
        <nav
          aria-label={t('operator.organisations.pagination')}
          className="mt-3 flex justify-end gap-2"
        >
          <Button
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            <ChevronLeft aria-hidden className="size-4" />
            {t('operator.organisations.previous')}
          </Button>
          <Button
            size="sm"
            disabled={!page.next}
            onClick={() => {
              const next = page.next;
              if (next) setCursors((c) => [...c, next]);
            }}
          >
            {t('operator.organisations.next')}
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </nav>
      ) : null}

      <CreateOrganisationDialog
        open={creating}
        onClose={() => setCreating(false)}
        onSessionEnded={sessionEnded}
        onCreated={(org) => {
          toast({
            variant: 'success',
            title: t('operator.organisations.created', { name: org.name }),
          });
          setCreating(false);
          setReload((n) => n + 1);
        }}
      />

      <PlanDialog
        organisation={planOf}
        onClose={() => setPlanOf(null)}
        onSessionEnded={sessionEnded}
        onSaved={() => {
          toast({
            variant: 'success',
            title: t('operatorPlan.saved', { name: planOf?.name ?? '' }),
          });
          setReload((n) => n + 1);
        }}
      />

      {demoResetOf ? (
        <DemoResetDialog
          organisation={demoResetOf}
          open
          onOpenChange={(open) => {
            if (!open) setDemoResetOf(null);
          }}
          onDone={() => setReload((n) => n + 1)}
        />
      ) : null}

      <PaymentsDialog
        organisation={paymentsOf}
        onClose={() => setPaymentsOf(null)}
        onSessionEnded={sessionEnded}
        onRefunded={(refund) => {
          const amount = formatPrice(refund.amount, refund.currency, locale);
          toast({
            variant: 'success',
            title:
              refund.status === 'processed'
                ? t('operatorRefunds.refunded', {
                    amount,
                    number: refund.credit_note_number ?? '-',
                  })
                : t('operatorRefunds.refundedPending', {
                    amount,
                    number: refund.credit_note_number ?? '-',
                  }),
          });
        }}
      />

      <SupportSessionDialog
        target={supportOf}
        onClose={() => setSupportOf(null)}
        onSessionEnded={sessionEnded}
        onGrantGone={() => setReload((n) => n + 1)}
      />

      <LifecycleDialog
        target={lifecycle}
        onClose={() => setLifecycle(null)}
        onSessionEnded={sessionEnded}
        onChanged={(org, mode) => {
          replaceRow(org);
          const titles = {
            cancel: t('operator.organisations.lifecycle.cancelled', {
              name: org.name,
              date: org.cancellation ? formatDate(org.cancellation.purge_after) : '',
            }),
            undo: t('operator.organisations.lifecycle.undone', { name: org.name }),
            hold: t('operator.organisations.lifecycle.held', { name: org.name }),
            release: t('operator.organisations.lifecycle.released', { name: org.name }),
          };
          toast({ variant: 'success', title: titles[mode] });
          setLifecycle(null);
        }}
      />

      <StatusChangeDialog
        organisation={changing}
        onClose={() => setChanging(null)}
        onSessionEnded={sessionEnded}
        onChanged={(org) => {
          replaceRow(org);
          toast({
            variant: 'success',
            title:
              org.status === 'suspended'
                ? t('operator.organisations.suspended', { name: org.name })
                : t('operator.organisations.reactivated', { name: org.name }),
          });
          setChanging(null);
        }}
      />
    </>
  );
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type CreateField = 'name' | 'owner_email' | 'owner_name' | 'slug' | 'base_currency';
const EMPTY = { name: '', owner_email: '', owner_name: '', slug: '', base_currency: 'USD' };

/** New organisation: name, the first owner's email (and name), optional slug, base currency. */
function CreateOrganisationDialog({
  open,
  onClose,
  onCreated,
  onSessionEnded,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (org: OperatorOrganisation) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<CreateField, string>>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const refs = {
    name: useRef<HTMLInputElement>(null),
    owner_email: useRef<HTMLInputElement>(null),
    owner_name: useRef<HTMLInputElement>(null),
    slug: useRef<HTMLInputElement>(null),
    base_currency: useRef<HTMLInputElement>(null),
  };

  const reset = () => {
    setValues(EMPTY);
    setErrors({});
    setFormError(null);
    setBusy(false);
  };

  const set = (field: CreateField, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const focusFirst = (found: Partial<Record<CreateField, string>>) => {
    const order: CreateField[] = ['name', 'owner_email', 'owner_name', 'slug', 'base_currency'];
    const first = order.find((f) => found[f]);
    if (first) refs[first].current?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Partial<Record<CreateField, string>> = {};
    const name = values.name.trim();
    const email = values.owner_email.trim();
    const slug = values.slug.trim();
    const currency = values.base_currency.trim().toUpperCase();
    if (!name) found.name = t('operator.organisations.create.errors.nameRequired');
    if (!email) found.owner_email = t('operator.organisations.create.errors.emailRequired');
    else if (!EMAIL_SHAPE.test(email)) {
      found.owner_email = t('operator.organisations.create.errors.emailInvalid');
    }
    if (slug && !SLUG.test(slug))
      found.slug = t('operator.organisations.create.errors.slugInvalid');
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      found.base_currency = t('operator.organisations.create.errors.currencyInvalid');
    }
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) {
      focusFirst(found);
      return;
    }
    setBusy(true);
    try {
      const created = await operatorApi.createOrganisation({
        name,
        owner_email: email,
        ...(values.owner_name.trim() ? { owner_name: values.owner_name.trim() } : {}),
        ...(slug ? { slug } : {}),
        ...(currency ? { base_currency: currency } : {}),
      });
      reset();
      onCreated(created);
    } catch (err) {
      setBusy(false);
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.status === 409) {
        const taken = { slug: t('operator.organisations.create.slugTaken') };
        setErrors(taken);
        focusFirst(taken);
        return;
      }
      const byField: Partial<Record<CreateField, string>> = {};
      const rest: typeof ui.fieldErrors = [];
      for (const fe of ui.fieldErrors) {
        const field = fe.pointer.replace(/^\//, '') as CreateField;
        if (field in refs) byField[field] ??= fe.message;
        else rest.push(fe);
      }
      setErrors(byField);
      focusFirst(byField);
      if (Object.keys(byField).length === 0 || rest.length > 0) setFormError(ui);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('operator.organisations.create.title')}</DialogTitle>
          <DialogDescription>{t('operator.organisations.create.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field label={t('operator.organisations.create.name')} required error={errors.name}>
            {(control) => (
              <Input
                ref={refs.name}
                name="name"
                autoComplete="organization"
                value={values.name}
                onChange={(e) => set('name', e.target.value)}
                {...control}
              />
            )}
          </Field>
          <Field
            label={t('operator.organisations.create.ownerEmail')}
            required
            error={errors.owner_email}
          >
            {(control) => (
              <Input
                ref={refs.owner_email}
                type="email"
                name="owner_email"
                autoComplete="off"
                value={values.owner_email}
                onChange={(e) => set('owner_email', e.target.value)}
                {...control}
              />
            )}
          </Field>
          <Field
            label={t('operator.organisations.create.ownerName')}
            hint={t('operator.organisations.create.ownerNameHint')}
            error={errors.owner_name}
          >
            {(control) => (
              <Input
                ref={refs.owner_name}
                name="owner_name"
                autoComplete="off"
                value={values.owner_name}
                onChange={(e) => set('owner_name', e.target.value)}
                {...control}
              />
            )}
          </Field>
          <Field
            label={t('operator.organisations.create.slug')}
            hint={t('operator.organisations.create.slugHint')}
            error={errors.slug}
          >
            {(control) => (
              <Input
                ref={refs.slug}
                name="slug"
                autoComplete="off"
                spellCheck={false}
                className="font-tag"
                value={values.slug}
                onChange={(e) => set('slug', e.target.value)}
                {...control}
              />
            )}
          </Field>
          <Field
            label={t('operator.organisations.create.currency')}
            hint={t('operator.organisations.create.currencyHint')}
            error={errors.base_currency}
          >
            {(control) => (
              <Input
                ref={refs.base_currency}
                name="base_currency"
                autoComplete="off"
                maxLength={3}
                className="w-28 font-tag uppercase"
                value={values.base_currency}
                onChange={(e) => set('base_currency', e.target.value.toUpperCase())}
                {...control}
              />
            )}
          </Field>
          <FormError
            message={formError ? uiErrorText(t, formError) : null}
            requestId={formError?.requestId}
          />
          <DialogFooter>
            <Button
              onClick={() => {
                reset();
                onClose();
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" loading={busy}>
              {t('operator.organisations.create.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Suspend X?" / "Reactivate X?" with what it means and an optional reason for the audit log. */
function StatusChangeDialog({
  organisation,
  onClose,
  onChanged,
  onSessionEnded,
}: {
  organisation: OperatorOrganisation | null;
  onClose: () => void;
  onChanged: (org: OperatorOrganisation) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  // The last organisation keeps the title and wording while the dialog animates closed.
  const [shown, setShown] = useState(organisation);
  if (organisation && organisation !== shown) setShown(organisation);
  const suspending = shown?.status === 'active';
  const name = shown?.name ?? '';

  const close = () => {
    setReason('');
    setError(null);
    setBusy(false);
    onClose();
  };

  const confirm = async () => {
    if (!organisation) return;
    setBusy(true);
    setError(null);
    try {
      const text = reason.trim() || undefined;
      const updated = suspending
        ? await operatorApi.suspend(organisation.id, text)
        : await operatorApi.reactivate(organisation.id, text);
      setReason('');
      setBusy(false);
      onChanged(updated);
    } catch (err) {
      setBusy(false);
      const ui = toOperatorError(err);
      if (!onSessionEnded(ui)) setError(ui);
    }
  };

  return (
    <Dialog open={organisation !== null} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {suspending
              ? t('operator.organisations.confirm.suspendTitle', { name })
              : t('operator.organisations.confirm.reactivateTitle', { name })}
          </DialogTitle>
          <DialogDescription>
            {suspending
              ? t('operator.organisations.confirm.suspendDescription')
              : t('operator.organisations.confirm.reactivateDescription')}
          </DialogDescription>
        </DialogHeader>
        <Field
          label={t('operator.organisations.confirm.reason')}
          hint={t('operator.organisations.confirm.reasonHint')}
        >
          {(control) => (
            <Textarea
              name="reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              {...control}
            />
          )}
        </Field>
        <FormError message={error ? uiErrorText(t, error) : null} requestId={error?.requestId} />
        <DialogFooter>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant={suspending ? 'danger' : 'primary'}
            loading={busy}
            onClick={() => void confirm()}
          >
            {suspending
              ? t('operator.organisations.actions.suspend')
              : t('operator.organisations.actions.reactivate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
