'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  LogIn,
  LogOut,
  Package,
  Plus,
  Printer,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCustody } from '@/components/custody/custody-provider';
import { DisposeDialog } from '@/components/lifecycle/lifecycle-dialogs';
import { AssetDetails, AssetStatusBadge } from '@/components/registry/asset-details';
import { DepartmentPicker } from '@/components/registry/department-picker';
import { LocationPicker } from '@/components/registry/location-picker';
import { PersonPicker } from '@/components/registry/person-picker';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { ExportDialog } from '@/components/exports/export-dialog';
import { useLabels } from '@/components/labels/labels-provider';
import { SavedViewsBar } from '@/components/views/saved-views-bar';
import { StatusBadge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import {
  BulkActionBar,
  DataTable,
  type DataTableColumn,
  type SortState,
} from '@/components/ui/data-table';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { availableActions, isOverdue } from '@/lib/custody/helpers';
import { EXPORT_PERMISSION } from '@/lib/exports/api';
import { assetsApi, peopleApi } from '@/lib/registry/api';
import {
  COLUMN_BY_SORT_KEY,
  PAGE_SIZE,
  SORT_KEY_BY_COLUMN,
  defaultViewState,
  NOT_DEPLOYABLE_STATE_TYPES,
  STATE_TYPE_FILTERS,
  hasActiveFilters,
  linkFromState,
  pageFromLink,
  readListLayout,
  stateFromLink,
  toAssetQuery,
  writeListLayout,
  type AssetViewState,
  type ListDensity,
} from '@/lib/registry/asset-view';
import { runBulk, type BulkItem, type BulkResult } from '@/lib/registry/bulk';
import { formatValue } from '@/lib/registry/custom-fields';
import { useLookups, type Lookups } from '@/lib/registry/queries';
import type { Asset } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import { useDebounced } from '@/lib/use-debounced';
import { BulkEditDialog, BulkResultsDialog, type BulkEditPatch } from './bulk-dialogs';
import { ColumnsDialog } from './columns-dialog';
import { uiErrorText } from '@/lib/error-text';
import { cn } from '@/lib/cn';
import { copyText } from '@/lib/clipboard';
import { useSupportSession } from '@/lib/support/api';

const ALL = '__all__';
/** One cell of the filter grid: the label on top, the control below, never wider than its column. */
const FILTER_FIELD = 'flex min-w-0 flex-col gap-1.5 text-sm font-medium';
/** A long choice ends in an ellipsis instead of pushing its column wider. */
const FILTER_SELECT = '[&>span]:min-w-0 [&>span]:truncate';

/**
 * Assets list (WEB-04): server-side search, filters (status, category, location, archived and one
 * custom field), sort and cursor pagination; a column picker; saved views kept on the server (personal or shared), CSV export and label printing;
 * row selection with bulk edit / archive / restore; a 480px quick-view drawer on row click and the
 * full page on Enter. Keyboard: arrows move between rows, Space selects, Enter opens.
 */
export function AssetsTable() {
  const i18n = useI18n();
  const { t } = i18n;
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const support = useSupportSession();
  const lookups = useLookups();
  const custody = useCustody();
  const labels = useLabels();
  const params = useSearchParams();

  // Deep links start filtered: the locations tree (`?location=`), a person's page (`?person=`) and the
  // dashboard tiles (`?state_type=`, `?assigned=yes`, `?overdue=1`). The list keeps its address up to
  // date (search, filters, sort, page: AT-019), so a reload or a copied link opens the same rows; the
  // columns and the density come from this browser (AT-024).
  const [layout] = useState(() => (typeof window === 'undefined' ? null : readListLayout()));
  const [state, setState] = useState<AssetViewState>(() => ({
    ...stateFromLink(params),
    ...(layout ? { columns: layout.columns } : {}),
  }));
  const personFromLink = useQuery({
    queryKey: ['person', state.person_id],
    queryFn: () => peopleApi.get(state.person_id),
    enabled: !!state.person_id && !state.person_name,
    retry: false,
  });
  const [searchText, setSearchText] = useState(state.q);
  const [cursors, setCursors] = useState<string[]>([]);
  // a linked page (`?page=3`) is reached by reading the pages before it for their cursors
  const [linkedPage] = useState(() => pageFromLink(params));
  const [restoring, setRestoring] = useState(linkedPage > 1);
  const [density, setDensity] = useState<ListDensity>(layout?.density ?? 'comfortable');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<Asset | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  // The notifications "labels ready" and "export ready" link here with the job to follow.
  const [followedExport, setFollowedExport] = useState<string | null>(() => params.get('export'));
  const [exportOpen, setExportOpen] = useState(() => !!params.get('export'));
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [disposeOpen, setDisposeOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<{ title: string; results: BulkResult[] } | null>(null);

  /** Any change of search, filters or sort starts again from page one with nothing selected. */
  const update = useCallback((patch: Partial<AssetViewState>) => {
    setState((current) => ({ ...current, ...patch }));
    setCursors([]);
    setSelected(new Set());
  }, []);

  const followedBatch = params.get('label_batch');
  useEffect(() => {
    if (!followedBatch && !params.get('export')) return;
    if (followedBatch) labels.open({ kind: 'batch', id: followedBatch });
    // the job is followed once; the address goes back to the plain list
    router.replace(routes.assets);
  }, [followedBatch, params, labels, router]);

  const debouncedSearch = useDebounced(searchText, 300);
  const searchSettled = useRef(false);
  useEffect(() => {
    // the first value is the search the list opened with (a link's `q`): nothing to start again
    if (!searchSettled.current) {
      searchSettled.current = true;
      return;
    }
    update({ q: debouncedSearch });
  }, [debouncedSearch, update]);

  // AT-019: open a linked page by walking the cursors of the pages before it (cached for Previous)
  useEffect(() => {
    if (linkedPage <= 1) return;
    let cancelled = false;
    const opened = state;
    void (async () => {
      const found: string[] = [];
      try {
        while (found.length < linkedPage - 1) {
          const query = toAssetQuery(opened, found[found.length - 1]);
          const page = await queryClient.fetchQuery({
            queryKey: ['assets', 'list', query],
            queryFn: () => assetsApi.list(query),
          });
          if (!page.page.has_more || !page.page.next_cursor) break;
          found.push(page.page.next_cursor);
        }
      } catch {
        found.length = 0; // the list shows page one and its own error, if any
      }
      if (cancelled) return;
      setCursors(found);
      setRestoring(false);
    })();
    return () => {
      cancelled = true;
    };
    // once, for the page the list was opened on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cursor = cursors[cursors.length - 1];
  const query = toAssetQuery(state, cursor);
  const list = useQuery({
    queryKey: ['assets', 'list', query],
    queryFn: () => assetsApi.list(query),
    placeholderData: keepPreviousData,
    enabled: !restoring,
  });

  // AT-019: the address follows the list (replace, not push: Back leaves the list as before)
  const address = linkFromState(state, cursors.length + 1).toString();
  const following = !!followedBatch || !!params.get('export');
  useEffect(() => {
    if (restoring || following) return;
    if (new URLSearchParams(window.location.search).toString() === address) return;
    router.replace(address ? `${routes.assets}?${address}` : routes.assets, { scroll: false });
  }, [address, restoring, following, router]);

  // AT-024: this browser keeps the columns and the density for the next visit
  useEffect(() => {
    writeListLayout({ columns: state.columns, density });
  }, [state.columns, density]);
  const rows = useMemo(() => list.data?.data ?? [], [list.data]);
  const total = list.data?.page.total;
  const pageStart = cursors.length * PAGE_SIZE;

  const refreshList = () => queryClient.invalidateQueries({ queryKey: ['assets'] });

  // ---- columns ------------------------------------------------------------------------------------
  const columns = useMemo<DataTableColumn<Asset>[]>(() => {
    const copyTag = async (tag: string) => {
      if (await copyText(tag)) {
        toast({ variant: 'success', title: t('assets.tagCopied', { tag }) });
      } else {
        toast({ variant: 'danger', title: t('assets.tagCopyFailed') });
      }
    };
    const byId: Record<string, DataTableColumn<Asset>> = {
      tag: {
        id: 'tag',
        header: t('assets.columns.tag'),
        mono: true,
        sticky: true,
        width: '150px',
        sortable: true,
        cell: (row) => (
          <span className="inline-flex items-center gap-1">
            <Link
              href={routes.assetView(row.id)}
              onClick={(e) => e.stopPropagation()}
              className="rounded-sm text-primary-text underline underline-offset-2"
            >
              {row.asset_tag}
            </Link>
            <IconButton
              icon={Copy}
              size="icon-sm"
              label={t('assets.copyTag', { tag: row.asset_tag })}
              onClick={(e) => {
                e.stopPropagation();
                void copyTag(row.asset_tag);
              }}
            />
          </span>
        ),
      },
      name: {
        id: 'name',
        header: t('assets.columns.name'),
        sortable: true,
        // a long name ends in an ellipsis with the whole name as the tooltip (AT-007)
        maxWidth: '20rem',
        cell: (row) => row.name ?? lookups.modelById.get(row.model_id ?? '')?.name ?? '',
      },
      model: {
        id: 'model',
        header: t('assets.columns.model'),
        maxWidth: '14rem',
        cell: (row) => lookups.modelById.get(row.model_id ?? '')?.name ?? '',
      },
      category: {
        id: 'category',
        header: t('assets.columns.category'),
        cell: (row) => lookups.categoryById.get(row.category_id)?.name ?? '',
      },
      status: {
        id: 'status',
        header: t('assets.columns.status'),
        cell: (row) => <AssetStatusBadge asset={row} lookups={lookups} />,
      },
      assignee: {
        id: 'assignee',
        sortable: true,
        header: t('assets.columns.assignee'),
        cell: (row) => {
          const assignment = row.current_assignment;
          if (!assignment) return <span className="text-muted">{'-'}</span>;
          return (
            <span className="inline-flex items-center gap-2">
              {assignment.target_type === 'person' ? (
                <Link
                  href={routes.personView(assignment.target_id)}
                  onClick={(e) => e.stopPropagation()}
                  className="rounded-sm text-primary-text underline underline-offset-2"
                >
                  {assignment.target_name}
                </Link>
              ) : (
                (assignment.target_name ?? '')
              )}
              {isOverdue(assignment) ? <StatusBadge type="overdue" /> : null}
            </span>
          );
        },
      },
      due: {
        id: 'due',
        sortable: true,
        header: t('assets.columns.due'),
        cell: (row) => {
          const due = row.current_assignment?.expected_return;
          return due ? i18n.formatDate(`${due}T00:00:00Z`, { timeZone: 'UTC' }) : '';
        },
      },
      location: {
        id: 'location',
        sortable: true,
        header: t('assets.columns.location'),
        maxWidth: '14rem',
        cell: (row) => lookups.locationLabel(row.location_id),
      },
      department: {
        id: 'department',
        header: t('assets.columns.department'),
        cell: (row) => lookups.departmentById.get(row.department_id ?? '')?.name ?? '',
      },
      serial: {
        id: 'serial',
        header: t('assets.columns.serial'),
        mono: true,
        cell: (row) => row.serial ?? '',
      },
      vendor: {
        id: 'vendor',
        header: t('assets.columns.vendor'),
        cell: (row) => lookups.vendorById.get(row.vendor_id ?? '')?.name ?? '',
      },
      purchase_date: {
        id: 'purchase_date',
        header: t('assets.columns.purchase_date'),
        sortable: true,
        cell: (row) => row.purchase_date ?? '',
      },
      warranty_end: {
        id: 'warranty_end',
        header: t('assets.columns.warranty_end'),
        sortable: true,
        cell: (row) => row.warranty_end ?? '',
      },
      created_at: {
        id: 'created_at',
        header: t('assets.columns.created_at'),
        sortable: true,
        cell: (row) => (row.created_at ? i18n.formatDate(row.created_at) : ''),
      },
    };
    return state.columns.flatMap((id): DataTableColumn<Asset>[] => {
      if (id.startsWith('cf:')) {
        const def = lookups.fields.find((f) => `cf:${f.key}` === id);
        return def
          ? [
              {
                id,
                header: def.label,
                cell: (row) => formatValue(def, row.custom_data?.[def.key], i18n),
              },
            ]
          : [];
      }
      return byId[id] ? [byId[id]] : [];
    });
    // `i18n` carries `t` and the formatters; the lookups object changes when any list loads.
  }, [state.columns, lookups, i18n, t, toast]);

  const sort: SortState | null = state.sort
    ? {
        columnId: COLUMN_BY_SORT_KEY[state.sort.replace(/^-/, '')] ?? '',
        direction: state.sort.startsWith('-') ? 'desc' : 'asc',
      }
    : null;

  // ---- saved views (the bar owns the list; this applies one) --------------------------------------------------------------------------------
  const applyView = (next: AssetViewState) => {
    setSearchText(next.q);
    setState(next);
    setCursors([]);
    setSelected(new Set());
  };

  // ---- bulk actions -------------------------------------------------------------------------------
  const selectedItems: BulkItem[] = rows
    .filter((r) => selected.has(r.id))
    .map((r) => ({ id: r.id, label: r.asset_tag }));

  const selectedRows = rows.filter((r) => selected.has(r.id));
  const eligibleFor = (action: 'checkout' | 'checkin') =>
    selectedRows.filter((row) => availableActions(row, can).includes(action));
  const eligibleCount = (action: 'checkout' | 'checkin') => eligibleFor(action).length;
  /** Bulk check-out (to one person) or check-in: only the selected assets that allow it take part. */
  const startBulkCustody = (action: 'checkout' | 'checkin') => {
    const assets = eligibleFor(action);
    if (assets.length === 0) return;
    const skipped = selectedRows.length - assets.length;
    if (skipped > 0) {
      toast({ variant: 'info', title: t(`custody.bulkSkipped.${action}`, { count: skipped }) });
    }
    custody.open({
      assets,
      action,
      onDone: () => {
        setSelected(new Set());
        void refreshList();
      },
    });
  };

  const finishBulk = async (title: string, outcome: BulkResult[]) => {
    await refreshList();
    setProgress(null);
    const failed = outcome.filter((r) => !r.ok);
    setSelected(new Set(failed.map((r) => r.item.id)));
    if (failed.length > 0) setResults({ title, results: outcome });
    else toast({ variant: 'success', title: t('assets.bulk.done', { count: outcome.length }) });
  };

  const applyEdit = async (patch: BulkEditPatch) => {
    setProgress({ done: 0, total: selectedItems.length });
    // the location is a move (`bulk-move`: a history entry per asset), everything else an update
    const outcome = await runBulk(
      selectedItems,
      (ids) =>
        'location_id' in patch
          ? assetsApi.bulkMove(ids, patch.location_id, patch.note)
          : assetsApi.bulkUpdate(ids, patch),
      { onProgress: (done, totalCount) => setProgress({ done, total: totalCount }) },
    );
    setBulkEditOpen(false);
    await finishBulk(
      'location_id' in patch ? t('bulkMove.resultsTitle') : t('assets.bulk.editResultsTitle'),
      outcome,
    );
  };

  /** Bulk dispose (M2-LIFE-05): one request per asset; checked-out assets are left out up front. */
  const disposable = selectedRows.filter((row) => !row.current_assignment);
  const startBulkDispose = () => {
    const skipped = selectedRows.length - disposable.length;
    if (skipped > 0) {
      toast({ variant: 'info', title: t('lifecycle.dispose.bulkSkipped', { count: skipped }) });
    }
    if (disposable.length > 0) setDisposeOpen(true);
  };

  const archiveSelected = async () => {
    setProgress({ done: 0, total: selectedItems.length });
    const restoring = state.archived === 'only';
    const outcome = await runBulk(
      selectedItems,
      (ids) => (restoring ? assetsApi.bulkRestore(ids) : assetsApi.bulkArchive(ids)),
      { onProgress: (done, totalCount) => setProgress({ done, total: totalCount }) },
    );
    await finishBulk(
      restoring ? t('assets.bulk.restoreResultsTitle') : t('assets.bulk.archiveResultsTitle'),
      outcome,
    );
  };

  const filtered = hasActiveFilters(state);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const canUpdate = can('asset:update');
  const canArchive = can('asset:delete');
  const loadFailed = list.error && !list.data;
  const catOptions = lookups.categories.map((c) => ({ value: c.id, label: c.name }));
  const modelOptions = lookups.models
    .filter((m) => !m.archived_at || m.id === state.model_id)
    .map((m) => ({
      value: m.id,
      label:
        `${lookups.manufacturerById.get(m.manufacturer_id ?? '')?.name ?? ''} ${m.name}`.trim(),
    }));
  const filterableFields = lookups.fields.filter((f) =>
    ['text', 'select', 'boolean', 'number', 'date'].includes(f.data_type),
  );
  const cfDef = filterableFields.find((f) => f.key === state.cf?.key);

  return (
    <div className="flex flex-col gap-3">
      {/*
        Search and filters: a grid of equal columns sized by the space the list really has (a
        container query, so the sidebar counts), one label over one control per cell, so every row
        lines up. With the 14px root font the steps are 406/616/826/1232px of list width: every
        column keeps about 195px, what "No custom field filter" needs. The checkboxes that refine a
        filter sit in one line under the grid, so they never make one column taller than the rest.
      */}
      {/*
        On a phone (below `sm`) only the search shows; the other filters fold behind a Filters
        button (closed at first, it says when some are on), so the first rows are on the first
        screen (AT-037).
      */}
      <div className="@container flex flex-col gap-2">
        <div
          id="asset-filters"
          className={cn(
            'grid grid-cols-1 items-end gap-3 @min-[29rem]:grid-cols-2 @min-[44rem]:grid-cols-3 @min-[59rem]:grid-cols-4 @min-[88rem]:grid-cols-6',
            filtersOpen ? null : 'max-sm:[&>*:not(:first-child)]:hidden',
          )}
        >
          <label className={cn(FILTER_FIELD, '@min-[29rem]:col-span-2')}>
            {t('assets.search')}
            <Input
              type="search"
              value={searchText}
              placeholder={t('assets.searchPlaceholder')}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </label>
          <FilterSelect
            label={t('assets.filters.status')}
            value={state.status_id}
            allLabel={t('assets.filters.allStatuses')}
            options={lookups.statuses
              .filter((s) => !s.archived_at)
              .map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => update({ status_id: v })}
          />
          <label className={FILTER_FIELD}>
            {t('assets.filters.stateType')}
            <Select
              aria-label={t('assets.filters.stateType')}
              className={FILTER_SELECT}
              value={state.state_type || ALL}
              onValueChange={(v) =>
                update({ state_type: v === ALL ? '' : (v as AssetViewState['state_type']) })
              }
              options={[
                { value: ALL, label: t('assets.filters.anyStateType') },
                ...STATE_TYPE_FILTERS.map((type) => ({ value: type, label: t(`status.${type}`) })),
                {
                  value: NOT_DEPLOYABLE_STATE_TYPES,
                  label: t('assets.filters.notDeployableGroup'),
                },
              ]}
            />
          </label>
          <FilterSelect
            label={t('assets.filters.category')}
            value={state.category_id}
            allLabel={t('assets.filters.allCategories')}
            options={catOptions}
            onChange={(v) => update({ category_id: v })}
          />
          <FilterSelect
            label={t('assets.filters.model')}
            value={state.model_id}
            allLabel={t('assets.filters.allModels')}
            options={modelOptions}
            onChange={(v) => update({ model_id: v })}
          />
          <div className={FILTER_FIELD}>
            <label htmlFor="filter-location">{t('assets.filters.location')}</label>
            <LocationPicker
              id="filter-location"
              clearable
              value={state.location_id}
              placeholder={t('assets.filters.allLocations')}
              onChange={(id) => update({ location_id: id })}
            />
          </div>
          <div className={FILTER_FIELD}>
            <label htmlFor="filter-department">{t('assets.filters.department')}</label>
            <DepartmentPicker
              id="filter-department"
              clearable
              value={state.department_id}
              placeholder={t('assets.filters.allDepartments')}
              onChange={(id) => update({ department_id: id })}
            />
          </div>
          <label className={FILTER_FIELD}>
            {t('assets.filters.assigned')}
            <Select
              aria-label={t('assets.filters.assigned')}
              className={FILTER_SELECT}
              value={state.assigned || ALL}
              onValueChange={(v) =>
                update({
                  assigned: v === ALL ? '' : (v as AssetViewState['assigned']),
                  ...(v === 'no' ? { person_id: '', person_name: '', overdue: false } : {}),
                })
              }
              options={[
                { value: ALL, label: t('assets.filters.anyAssigned') },
                { value: 'yes', label: t('assets.filters.checkedOut') },
                { value: 'no', label: t('assets.filters.inStock') },
              ]}
            />
          </label>
          <FilterSelect
            label={t('assets.filters.confirmation')}
            value={state.confirmation}
            allLabel={t('common.any')}
            options={[
              { value: 'waiting', label: t('assets.filters.confirmationWaiting') },
              { value: 'reported', label: t('assets.filters.confirmationReported') },
            ]}
            onChange={(v) => update({ confirmation: v as AssetViewState['confirmation'] })}
          />
          <div className={FILTER_FIELD}>
            <label htmlFor="filter-person">{t('assets.filters.heldBy')}</label>
            <PersonPicker
              id="filter-person"
              clearable
              includeInactive
              value={
                state.person_id
                  ? {
                      id: state.person_id,
                      display_name:
                        state.person_name || personFromLink.data?.value.display_name || '',
                    }
                  : null
              }
              placeholder={t('assets.filters.anyPerson')}
              onChange={(person) =>
                update({
                  person_id: person?.id ?? '',
                  person_name: person?.display_name ?? '',
                  ...(person && state.assigned === 'no' ? { assigned: '' as const } : {}),
                })
              }
            />
          </div>
          <label className={FILTER_FIELD}>
            {t('assets.filters.archived')}
            <Select
              aria-label={t('assets.filters.archived')}
              className={FILTER_SELECT}
              value={state.archived}
              onValueChange={(v) => update({ archived: v as AssetViewState['archived'] })}
              options={[
                { value: 'exclude', label: t('assets.filters.activeOnly') },
                { value: 'include', label: t('assets.filters.includeArchived') },
                { value: 'only', label: t('assets.filters.archivedOnly') },
              ]}
            />
          </label>
          {filterableFields.length > 0 ? (
            <label className={FILTER_FIELD}>
              {t('assets.filters.customField')}
              <Select
                aria-label={t('assets.filters.customField')}
                className={FILTER_SELECT}
                value={state.cf?.key ?? ALL}
                onValueChange={(key) => update({ cf: key === ALL ? null : { key, value: '' } })}
                options={[
                  { value: ALL, label: t('assets.filters.noCustomField') },
                  ...filterableFields.map((f) => ({ value: f.key, label: f.label })),
                ]}
              />
            </label>
          ) : null}
          {/* The value of the chosen custom field is a cell of its own, labelled with the field. */}
          {cfDef ? (
            <label className={FILTER_FIELD}>
              <span className="truncate">{cfDef.label}</span>
              {cfDef.data_type === 'select' || cfDef.data_type === 'boolean' ? (
                <Select
                  aria-label={t('assets.filters.customValue', { field: cfDef.label })}
                  className={FILTER_SELECT}
                  value={state.cf?.value || ALL}
                  onValueChange={(v) =>
                    update({ cf: { key: cfDef.key, value: v === ALL ? '' : v } })
                  }
                  options={[
                    { value: ALL, label: t('common.any') },
                    ...(cfDef.data_type === 'boolean'
                      ? [
                          { value: 'true', label: t('common.yes') },
                          { value: 'false', label: t('common.no') },
                        ]
                      : (cfDef.options ?? []).map((o) => ({
                          value: o.value,
                          label: o.label ?? o.value,
                        }))),
                  ]}
                />
              ) : (
                <Input
                  aria-label={t('assets.filters.customValue', { field: cfDef.label })}
                  value={state.cf?.value ?? ''}
                  onChange={(e) => update({ cf: { key: cfDef.key, value: e.target.value } })}
                />
              )}
            </label>
          ) : null}
        </div>
        <Button
          size="sm"
          aria-expanded={filtersOpen}
          aria-controls="asset-filters"
          className="self-start sm:hidden"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal aria-hidden className="size-4" />
          {hasActiveFilters({ ...state, q: '' })
            ? t('assets.filters.toggleActive')
            : t('assets.filters.toggle')}
        </Button>
        {/* Overdue first: it is always there, so it never moves when a location is chosen. */}
        <div
          className={cn(
            'flex flex-wrap items-center gap-x-6 gap-y-1',
            filtersOpen ? null : 'max-sm:hidden',
          )}
        >
          <Checkbox
            label={t('assets.filters.overdueOnly')}
            checked={state.overdue}
            onCheckedChange={(v) =>
              update({
                overdue: v === true,
                ...(v === true && state.assigned === 'no' ? { assigned: '' as const } : {}),
              })
            }
          />
          {state.location_id ? (
            <Checkbox
              label={t('assets.filters.includeSublocations')}
              checked={state.include_sublocations}
              onCheckedChange={(v) => update({ include_sublocations: v === true })}
            />
          ) : null}
        </div>
      </div>

      {state.receipt_id ? (
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="receipt-filter"
            className="inline-flex items-center gap-1 rounded-full border border-border bg-sunken py-0.5 pe-1 ps-3 text-sm"
          >
            {t('assets.filters.receiptChip')}
            <IconButton
              icon={X}
              size="icon-sm"
              label={t('assets.filters.removeReceipt')}
              onClick={() => update({ receipt_id: '' })}
            />
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {/* saved views are personal: a support session has none (ED-82) */}
        {support ? null : <SavedViewsBar current={state} lookups={lookups} onApply={applyView} />}
        {filtered ? (
          <Button
            size="sm"
            variant="link"
            onClick={() => {
              setSearchText('');
              update({ ...defaultViewState(), columns: state.columns, sort: state.sort });
            }}
          >
            {t('assets.filters.clearAll')}
          </Button>
        ) : null}
        <span className="ms-auto flex flex-wrap items-center gap-2">
          {can(EXPORT_PERMISSION) ? (
            <Button
              size="sm"
              onClick={() => {
                setFollowedExport(null);
                setExportOpen(true);
              }}
            >
              <Download aria-hidden className="size-4" />
              {t('exports.button')}
            </Button>
          ) : null}
          {can('asset:label') ? (
            <Button
              size="sm"
              disabled={rows.length === 0}
              onClick={() =>
                labels.open({ kind: 'filter', query: toAssetQuery(state), total: total ?? null })
              }
            >
              <Printer aria-hidden className="size-4" />
              {t('labels.printFiltered')}
            </Button>
          ) : null}
          <Button size="sm" onClick={() => setColumnsOpen(true)}>
            <Columns3 aria-hidden className="size-4" />
            {t('assets.columnsButton')}
          </Button>
          <Select
            aria-label={t('table.density')}
            value={density}
            onValueChange={(v) => setDensity(v === 'compact' ? 'compact' : 'comfortable')}
            options={[
              { value: 'comfortable', label: t('table.comfortable') },
              { value: 'compact', label: t('table.compact') },
            ]}
            className="w-44"
          />
        </span>
      </div>

      {loadFailed ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        >
          {t('assets.loadFailed')}
        </Banner>
      ) : null}

      <DataTable
        label={t('assets.tableLabel')}
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.asset_tag}
        density={density}
        selectable
        selectedIds={selected}
        onSelectedIdsChange={setSelected}
        onRowClick={setOpen}
        onRowOpen={(row) => router.push(routes.assetView(row.id))}
        sort={sort}
        onSortChange={(next) =>
          update({
            sort: next
              ? `${next.direction === 'desc' ? '-' : ''}${SORT_KEY_BY_COLUMN[next.columnId] ?? ''}`
              : '',
          })
        }
        loading={list.isLoading || lookups.loading}
        className={list.isPlaceholderData ? 'opacity-60' : undefined}
        empty={
          filtered ? (
            <EmptyState
              icon={Package}
              title={t('assets.noMatchTitle')}
              description={t('assets.noMatchDescription')}
              actions={
                <Button
                  onClick={() => {
                    setSearchText('');
                    update({ ...defaultViewState(), columns: state.columns });
                  }}
                >
                  {t('assets.filters.clearAll')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Package}
              title={t('assets.emptyTitle')}
              description={t('assets.emptyDescription')}
              actions={
                can('asset:create') ? (
                  <Button asChild variant="primary">
                    <Link href={routes.assetNew}>
                      <Plus aria-hidden className="size-4" />
                      {t('assets.newAsset')}
                    </Link>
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
          data-testid="assets-range"
        >
          {rows.length === 0
            ? ''
            : total !== undefined && total !== null
              ? t('assets.range', { from: pageStart + 1, to: pageStart + rows.length, total })
              : t('assets.rangeNoTotal', { from: pageStart + 1, to: pageStart + rows.length })}
        </p>
        <nav aria-label={t('assets.pagination')} className="flex gap-2">
          <Button
            size="sm"
            disabled={cursors.length === 0}
            onClick={() => {
              setCursors((c) => c.slice(0, -1));
              setSelected(new Set());
            }}
          >
            <ChevronLeft aria-hidden className="size-4" />
            {t('assets.previousPage')}
          </Button>
          <Button
            size="sm"
            disabled={!list.data?.page.has_more || !list.data.page.next_cursor}
            onClick={() => {
              const next = list.data?.page.next_cursor;
              if (next) setCursors((c) => [...c, next]);
              setSelected(new Set());
            }}
          >
            {t('assets.nextPage')}
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </nav>
      </div>

      <BulkActionBar count={selected.size} onClear={() => setSelected(new Set())}>
        {state.archived === 'only' ? (
          canArchive ? (
            <Button size="sm" onClick={() => setArchiveOpen(true)}>
              {t('assets.bulk.restore')}
            </Button>
          ) : null
        ) : (
          <>
            {can('asset:checkout') ? (
              <Button
                size="sm"
                disabled={eligibleCount('checkout') === 0}
                onClick={() => startBulkCustody('checkout')}
              >
                <LogOut aria-hidden className="size-4" />
                {t('assets.bulk.checkOut', { count: eligibleCount('checkout') })}
              </Button>
            ) : null}
            {can('asset:checkin') ? (
              <Button
                size="sm"
                disabled={eligibleCount('checkin') === 0}
                onClick={() => startBulkCustody('checkin')}
              >
                <LogIn aria-hidden className="size-4" />
                {t('assets.bulk.checkIn', { count: eligibleCount('checkin') })}
              </Button>
            ) : null}
            {can('asset:label') ? (
              <Button
                size="sm"
                onClick={() => labels.open({ kind: 'assets', assets: selectedRows })}
              >
                <Printer aria-hidden className="size-4" />
                {t('labels.printSelected', { count: selectedRows.length })}
              </Button>
            ) : null}
            {canUpdate ? (
              <Button size="sm" onClick={() => setBulkEditOpen(true)}>
                {t('assets.bulk.edit')}
              </Button>
            ) : null}
            {canArchive ? (
              <Button size="sm" disabled={disposable.length === 0} onClick={startBulkDispose}>
                {t('lifecycle.dispose.bulkSubmit', { count: disposable.length })}
              </Button>
            ) : null}
            {canArchive ? (
              <Button size="sm" onClick={() => setArchiveOpen(true)}>
                {t('common.archive')}
              </Button>
            ) : null}
          </>
        )}
      </BulkActionBar>

      <QuickView asset={open} lookups={lookups} onClose={() => setOpen(null)} />
      <ColumnsDialog
        open={columnsOpen}
        onOpenChange={setColumnsOpen}
        columns={state.columns}
        fields={lookups.fields}
        onChange={(next) => setState((s) => ({ ...s, columns: next }))}
      />
      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        resource="assets"
        query={toAssetQuery(state)}
        jobId={followedExport ?? undefined}
      />
      <BulkEditDialog
        open={bulkEditOpen}
        onOpenChange={setBulkEditOpen}
        items={selectedItems}
        lookups={lookups}
        progress={progress}
        onApply={(patch) => void applyEdit(patch)}
      />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={
          state.archived === 'only'
            ? t('assets.bulk.restoreTitle', { count: selectedItems.length })
            : t('assets.bulk.archiveTitle', { count: selectedItems.length })
        }
        description={
          state.archived === 'only'
            ? t('assets.bulk.restoreDescription')
            : t('assets.bulk.archiveDescription')
        }
        confirmLabel={state.archived === 'only' ? t('assets.bulk.restore') : t('common.archive')}
        destructive={state.archived !== 'only'}
        onConfirm={archiveSelected}
      >
        <p className="rounded-md bg-sunken p-3 font-tag text-sm">
          {selectedItems
            .slice(0, 8)
            .map((i) => i.label)
            .join(', ')}
          {selectedItems.length > 8 ? ', ...' : ''}
        </p>
      </ConfirmDialog>
      {canArchive ? (
        <DisposeDialog
          open={disposeOpen}
          onOpenChange={setDisposeOpen}
          assets={disposable}
          onBulkDone={(outcome) => finishBulk(t('lifecycle.dispose.resultsTitle'), outcome)}
        />
      ) : null}
      <BulkResultsDialog
        results={results?.results ?? null}
        title={results?.title ?? ''}
        onClose={() => setResults(null)}
      />
    </div>
  );
}

function FilterSelect({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string;
  value: string;
  allLabel: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className={FILTER_FIELD}>
      {label}
      <Select
        aria-label={label}
        className={FILTER_SELECT}
        value={value || ALL}
        onValueChange={(v) => onChange(v === ALL ? '' : v)}
        options={[{ value: ALL, label: allLabel }, ...options]}
      />
    </label>
  );
}

/** The 480px drawer behind a row click: the key fields, with a link to the full page. */
function QuickView({
  asset,
  lookups,
  onClose,
}: {
  asset: Asset | null;
  lookups: Lookups;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { can } = useAuth();
  const detail = useQuery({
    queryKey: ['asset', asset?.id],
    queryFn: () => assetsApi.get(asset!.id, ['model', 'category', 'location', 'vendor']),
    enabled: !!asset,
  });
  const shown = detail.data?.value ?? asset;
  return (
    <Drawer open={asset !== null} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle className="font-tag">{asset?.asset_tag}</DrawerTitle>
          <DrawerDescription>
            {asset?.name ??
              lookups.modelById.get(asset?.model_id ?? '')?.name ??
              t('assets.drawerDescription')}
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody>
          {shown ? (
            detail.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <AssetDetails asset={shown} lookups={lookups} />
            )
          ) : null}
          {detail.error ? (
            <Banner tone="danger">{uiErrorText(t, getApi().toUiError(detail.error))}</Banner>
          ) : null}
        </DrawerBody>
        <DrawerFooter>
          {asset && can('asset:update') ? (
            <Button asChild>
              <Link href={routes.assetEdit(asset.id)}>{t('common.edit')}</Link>
            </Button>
          ) : null}
          {asset ? (
            <Button asChild variant="primary">
              <Link href={routes.assetView(asset.id)}>{t('common.openFullPage')}</Link>
            </Button>
          ) : null}
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
