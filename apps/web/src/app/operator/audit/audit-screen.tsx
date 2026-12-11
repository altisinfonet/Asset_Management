'use client';

import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Download,
  ScrollText,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { useToast } from '@/components/ui/toast';
import { useI18n, type Translator } from '@/i18n';
import {
  operatorApi,
  toOperatorError,
  type Operator,
  type OperatorAuditEvent,
  type OperatorOrganisation,
} from '@/lib/operator/api';
import { actionLabel } from '@/lib/operator/audit-labels';
import {
  hasOperatorAuditFilters,
  operatorAuditParamsFromView,
  operatorAuditQuery,
  operatorAuditViewFromParams,
  type OperatorAuditView,
} from '@/lib/operator/audit-view';
import { useOperatorSession } from '@/lib/operator/session';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';
import { OperatorAuditDrawer } from './audit-drawer';
import { OperatorAuditFilters } from './audit-filters';

export { actionLabel } from '@/lib/operator/audit-labels';

const PAGE_SIZE = 25;
const GROUP_PAGE_SIZE = 50;

/** What a group shows once opened: its requests, page by page. */
interface Expanded {
  items: OperatorAuditEvent[];
  cursor: string | null;
  loading: boolean;
  failed: boolean;
}

/** A line of the table: an entry, a support session's requests in one, one of those requests, or its status. */
type Line =
  | { kind: 'event'; id: string; event: OperatorAuditEvent }
  | { kind: 'group'; id: string; event: OperatorAuditEvent; open: boolean }
  | { kind: 'child'; id: string; event: OperatorAuditEvent }
  | { kind: 'status'; id: string; groupId: string; state: 'loading' | 'failed' | 'more' };

/** "12:41-12:43" (or with the dates when the session spans days). */
function timeRange(
  formatDateTime: Translator['formatDateTime'],
  first: string,
  last: string,
): string {
  const sameDay = first.slice(0, 10) === last.slice(0, 10);
  const time = { dateStyle: undefined, timeStyle: 'short' } as const;
  return sameDay
    ? `${formatDateTime(first, time)}–${formatDateTime(last, time)}`
    : `${formatDateTime(first)}–${formatDateTime(last)}`;
}

/** The one line of a support session's requests (founder 2026-12-11). */
export function groupSummary(
  t: Translator['t'],
  formatDateTime: Translator['formatDateTime'],
  event: OperatorAuditEvent,
): string {
  const group = event.group!;
  return t('operator.audit.group.summary', {
    operator: event.operator_email ?? t('operator.audit.none'),
    organisation: event.organisation_name ?? t('operator.audit.none'),
    requests: t('operator.audit.group.requests', { count: group.count }),
    range: timeRange(formatDateTime, group.first_at, group.last_at),
  });
}

/**
 * Operator console -> Audit log (M4-TOPS-01; made as useful as Settings > Audit log on 2026-12-11): every
 * operator sign-in attempt and action in plain words, newest first, "Load more" through the cursor. Filters by
 * operator, organisation (`?organisation=<id>`, the link on an organisation's row), action, outcome and dates,
 * kept in the address; the requests of each support session in one line that opens to the requests (grouped by
 * the API, so pages stay exact); a drawer with everything an entry recorded; the CSV export of the filtered list.
 */
export function OperatorAuditScreen() {
  const { t, formatDateTime } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { ended } = useOperatorSession();
  const { toast, error: toastError } = useToast();
  const [view, setView] = useState<OperatorAuditView>(() => operatorAuditViewFromParams(params));
  const [events, setEvents] = useState<OperatorAuditEvent[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, Expanded>>({});
  const [open, setOpen] = useState<OperatorAuditEvent | null>(null);
  const [exporting, setExporting] = useState(false);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [organisations, setOrganisations] = useState<OperatorOrganisation[]>([]);
  const [listsLoading, setListsLoading] = useState(true);

  // the address follows the filters (replace: Back leaves the page as it was)
  const address = operatorAuditParamsFromView(view).toString();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).toString() === address) return;
    const base = routes.operatorAudit();
    router.replace(address ? `${base}?${address}` : base, { scroll: false });
  }, [address, router]);

  const badRange = view.from !== '' && view.to !== '' && view.to < view.from;
  const filters = useMemo(() => operatorAuditQuery(view), [view]);
  const query = useMemo(
    () => ({ ...filters, ...(view.group ? { group: 'support_session' as const } : {}) }),
    [filters, view.group],
  );
  // The first page shown belongs to this query and reload; anything else is still loading.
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
    Promise.all([
      operatorApi.operators(controller.signal),
      operatorApi.organisations(undefined, controller.signal),
    ])
      .then(([ops, orgs]) => {
        setOperators(ops);
        setOrganisations(orgs);
      })
      .catch(() => {
        // the filters still work by what the address says; the page's own load reports a failure
      })
      .finally(() => {
        if (!controller.signal.aborted) setListsLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (badRange) return;
    const controller = new AbortController();
    operatorApi
      .auditEvents({ limit: PAGE_SIZE, ...query }, controller.signal)
      .then((page) => {
        setEvents(page.data);
        setCursor(page.page.has_more ? page.page.next_cursor : null);
        setExpanded({});
        setFailed(false);
        setLoadedKey(key);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setEvents(null);
        setLoadedKey(key);
        fail(err);
      });
    return () => controller.abort();
  }, [query, key, badRange, fail]);

  const update = (patch: Partial<OperatorAuditView>) => setView((v) => ({ ...v, ...patch }));

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await operatorApi.auditEvents({ limit: PAGE_SIZE, cursor, ...query });
      setEvents((current) => [...(current ?? []), ...page.data]);
      setCursor(page.page.has_more ? page.page.next_cursor : null);
    } catch (err) {
      fail(err);
    } finally {
      setLoadingMore(false);
    }
  };

  /** The requests of one support session, with the list's filters (so they add up to the group's count). */
  const loadGroup = useCallback(
    async (group: OperatorAuditEvent, after: string | null) => {
      const sessionId = group.group!.session_id;
      setExpanded((all) => ({
        ...all,
        [group.id]: {
          items: all[group.id]?.items ?? [],
          cursor: after,
          loading: true,
          failed: false,
        },
      }));
      try {
        const page = await operatorApi.auditEvents({
          ...filters,
          support_session_id: sessionId,
          action: 'operator.support.request',
          limit: GROUP_PAGE_SIZE,
          ...(after ? { cursor: after } : {}),
        });
        setExpanded((all) => ({
          ...all,
          [group.id]: {
            items: [...(after ? (all[group.id]?.items ?? []) : []), ...page.data],
            cursor: page.page.has_more ? page.page.next_cursor : null,
            loading: false,
            failed: false,
          },
        }));
      } catch (err) {
        if (toOperatorError(err).status === 401) ended();
        setExpanded((all) => ({
          ...all,
          [group.id]: {
            items: all[group.id]?.items ?? [],
            cursor: after,
            loading: false,
            failed: true,
          },
        }));
      }
    },
    [filters, ended],
  );

  const toggleGroup = (group: OperatorAuditEvent) => {
    if (expanded[group.id]) {
      setExpanded(({ [group.id]: _closed, ...rest }) => rest);
    } else {
      void loadGroup(group, null);
    }
  };

  const lines = useMemo<Line[]>(() => {
    const out: Line[] = [];
    for (const event of events ?? []) {
      if (!event.group) {
        out.push({ kind: 'event', id: event.id, event });
        continue;
      }
      const state = expanded[event.id];
      out.push({ kind: 'group', id: `group-${event.id}`, event, open: !!state });
      if (!state) continue;
      for (const child of state.items)
        out.push({ kind: 'child', id: `child-${child.id}`, event: child });
      if (state.loading)
        out.push({ kind: 'status', id: `status-${event.id}`, groupId: event.id, state: 'loading' });
      else if (state.failed)
        out.push({ kind: 'status', id: `status-${event.id}`, groupId: event.id, state: 'failed' });
      else if (state.cursor)
        out.push({ kind: 'status', id: `status-${event.id}`, groupId: event.id, state: 'more' });
    }
    return out;
  }, [events, expanded]);

  const groupOf = (id: string) => events?.find((e) => e.id === id);

  const onLine = (line: Line) => {
    if (line.kind === 'group') toggleGroup(line.event);
    else if (line.kind === 'event' || line.kind === 'child') setOpen(line.event);
  };

  const columns = useMemo<DataTableColumn<Line>[]>(
    () => [
      // who sits under when (one column), so the table fits a laptop window (1280 px) without scrolling sideways
      {
        id: 'at',
        header: t('operator.audit.columns.whenWho'),
        cell: (line) =>
          line.kind === 'status' ? null : (
            <span className={cn('flex flex-col py-1', line.kind === 'child' && 'pl-6')}>
              <time dateTime={line.event.at} className={cn(line.kind === 'child' && 'text-muted')}>
                {formatDateTime(
                  line.event.at,
                  line.kind === 'child' ? { timeStyle: 'medium' } : {},
                )}
              </time>
              <span className="max-w-56 truncate text-xs text-muted">
                {line.event.operator_email ?? t('operator.audit.none')}
              </span>
            </span>
          ),
      },
      {
        id: 'action',
        header: t('operator.audit.columns.action'),
        cell: (line) => (
          <span className="block min-w-72 whitespace-normal">{actionCell(line)}</span>
        ),
      },
      {
        id: 'organisation',
        header: t('operator.audit.columns.organisation'),
        maxWidth: '12rem',
        cell: (line) =>
          line.kind === 'status'
            ? null
            : (line.event.organisation_name ?? t('operator.audit.none')),
      },
      {
        id: 'outcome',
        header: t('operator.audit.columns.outcome'),
        cell: (line) => {
          if (line.kind === 'status') return null;
          if (line.kind === 'group') {
            const failedCount = line.event.group!.failed;
            return failedCount > 0 ? (
              <Badge tone="danger" icon={CircleX}>
                {t('operator.audit.group.refused', { count: failedCount })}
              </Badge>
            ) : (
              <Badge tone="success" icon={CircleCheck}>
                {t('operator.audit.group.allOk')}
              </Badge>
            );
          }
          return line.event.outcome === 'succeeded' ? (
            <Badge tone="success" icon={CircleCheck}>
              {t('operator.audit.outcome.succeeded')}
            </Badge>
          ) : (
            <Badge tone="danger" icon={CircleX}>
              {t('operator.audit.outcome.failed')}
            </Badge>
          );
        },
      },
      {
        id: 'ip',
        header: t('operator.audit.columns.ip'),
        mono: true,
        hideBelow: 'wide',
        cell: (line) =>
          line.kind === 'status' ? null : (line.event.ip ?? t('operator.audit.none')),
      },
      {
        id: 'open',
        header: t('operator.audit.drawer.details'),
        srOnlyHeader: true,
        cell: (line) => {
          if (line.kind === 'status') return null;
          if (line.kind === 'group') {
            const Icon = line.open ? ChevronDown : ChevronRight;
            return (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={line.open}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleGroup(line.event);
                }}
              >
                <Icon aria-hidden className="size-4" />
                {line.open ? t('operator.audit.group.hide') : t('operator.audit.group.show')}
              </Button>
            );
          }
          return (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`${t('operator.audit.drawer.details')}: ${actionLabel(t, line.event.action, line.event)}, ${formatDateTime(line.event.at)}`}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(line.event);
              }}
            >
              {t('operator.audit.drawer.details')}
            </Button>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actionCell/toggleGroup read the current state
    [t, formatDateTime, events, expanded, loadGroup],
  );

  /** The action column: the entry in words, a session's line, or the state of its requests. */
  function actionCell(line: Line) {
    if (line.kind === 'status') {
      const group = groupOf(line.groupId);
      if (line.state === 'loading')
        return <span className="pl-6 text-muted">{t('operator.audit.group.loading')}</span>;
      if (line.state === 'failed')
        return (
          <span className="pl-6 text-danger-text">{t('operator.audit.group.loadFailed')}</span>
        );
      return group ? (
        <span className="pl-6">
          <Button
            size="sm"
            variant="link"
            onClick={(e) => {
              e.stopPropagation();
              void loadGroup(group, expanded[group.id]?.cursor ?? null);
            }}
          >
            {t('operator.audit.group.more')}
          </Button>
        </span>
      ) : null;
    }
    if (line.kind === 'group')
      return (
        <span className="font-medium" data-testid="op-audit-group">
          {groupSummary(t, formatDateTime, line.event)}
        </span>
      );
    return (
      <span className={cn(line.kind === 'child' && 'pl-6')}>
        {actionLabel(t, line.event.action, line.event)}
      </span>
    );
  }

  const exportCsv = async () => {
    setExporting(true);
    try {
      await operatorApi.exportAuditEvents(filters);
      toast({ title: t('operator.audit.exported'), variant: 'success' });
    } catch (err) {
      if (toOperatorError(err).status === 401) ended();
      else toastError('operator.audit.exportFailed', toOperatorError(err).requestId);
    } finally {
      setExporting(false);
    }
  };

  const filtered = hasOperatorAuditFilters(view);

  return (
    <>
      <PageTitle title={t('operator.audit.title')} />
      <PageHeader
        title={t('operator.audit.title')}
        description={t('operator.audit.description')}
        actions={
          <Button loading={exporting} disabled={badRange} onClick={() => void exportCsv()}>
            <Download aria-hidden className="size-4" />
            {t('operator.audit.exportCsv')}
          </Button>
        }
      />
      <OperatorAuditFilters
        view={view}
        operators={operators}
        organisations={organisations}
        loadingLists={listsLoading}
        onChange={update}
      />
      {failed && !loading && !events ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => setReload((n) => n + 1)}>{t('common.retry')}</Button>}
        >
          {t('operator.audit.loadFailed')}
        </Banner>
      ) : (
        <>
          <DataTable
            label={t('operator.audit.tableLabel')}
            columns={columns}
            rows={loading || badRange ? [] : lines}
            getRowId={(line) => line.id}
            getRowLabel={(line) =>
              line.kind === 'status'
                ? ''
                : line.kind === 'group'
                  ? groupSummary(t, formatDateTime, line.event)
                  : `${actionLabel(t, line.event.action, line.event)} ${formatDateTime(line.event.at)}`
            }
            onRowClick={onLine}
            loading={loading}
            empty={
              <EmptyState
                icon={ScrollText}
                title={t('operator.audit.emptyTitle')}
                description={
                  filtered
                    ? t('operator.audit.emptyFiltered')
                    : t('operator.audit.emptyDescription')
                }
              />
            }
          />
          {cursor && !loading ? (
            <div className="mt-4 flex justify-center">
              <Button loading={loadingMore} onClick={() => void loadMore()}>
                {t('operator.audit.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <OperatorAuditDrawer
        event={open}
        onClose={() => setOpen(null)}
        onShowSession={(session) => {
          setOpen(null);
          update({ session, group: false });
        }}
      />
    </>
  );
}
