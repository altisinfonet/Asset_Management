'use client';

import { useQuery } from '@tanstack/react-query';
import { Layers, Plus } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { FormDialog, type FormFieldSpec } from '@/components/registry/form-dialog';
import { SectionHeader } from '@/components/registry/section-header';
import { useEditor } from '@/components/registry/use-runner';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { assetsApi, categoriesApi } from '@/lib/registry/api';
import {
  useCategoriesOfAllKinds,
  useCustomFields,
  useInvalidateLookups,
} from '@/lib/registry/queries';
import type { Category } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import { licensesApi } from '@/lib/licenses/api';
import { accessoriesApi, consumablesApi } from '@/lib/stock/api';

/** The kinds a category can be created with here (the contract also names component). */
type CategoryKind = 'asset' | 'accessory' | 'consumable' | 'license';
const KINDS: CategoryKind[] = ['asset', 'accessory', 'consumable', 'license'];
const ALL = 'all';

const kindOf = (category: Category): CategoryKind =>
  category.kind === 'accessory' || category.kind === 'consumable' || category.kind === 'license'
    ? category.kind
    : 'asset';

/**
 * Categories (WEB-08): create (with a kind: asset, accessory or consumable), rename, tag prefix,
 * archive with the impact stated first, and restore an archived one.
 */
export function CategoriesScreen() {
  const t = useT();
  const { can } = useAuth();
  const manage = can('catalog:manage');
  const { toast } = useToast();
  const invalidate = useInvalidateLookups();
  const [showArchived, setShowArchived] = useState(false);
  const [kindFilter, setKindFilter] = useState<string>(ALL);
  const categories = useCategoriesOfAllKinds({ includeArchived: showArchived });
  const fields = useCustomFields();
  const editor = useEditor(categoriesApi.get);
  const [archiving, setArchiving] = useState<Category | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);

  const rows = useMemo(
    () => (categories.data ?? []).filter((c) => kindFilter === ALL || kindOf(c) === kindFilter),
    [categories.data, kindFilter],
  );

  const fieldCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const field of fields.data ?? []) {
      if (field.category_id)
        counts.set(field.category_id, (counts.get(field.category_id) ?? 0) + 1);
    }
    return counts;
  }, [fields.data]);
  const sharedFields = (fields.data ?? []).filter((f) => !f.category_id).length;

  const columns = useMemo<DataTableColumn<Category>[]>(() => {
    const restore = async (category: Category) => {
      setRestoring(category.id);
      try {
        await categoriesApi.restore(category.id);
        await invalidate();
        toast({ variant: 'success', title: t('categories.restored') });
      } catch (err) {
        const ui = getApi().toUiError(err);
        // A live category of the same kind has the name meanwhile (409 duplicate at /name).
        const duplicate = ui.status === 409 && ui.fieldErrors.some((e) => e.pointer === '/name');
        toast({
          variant: 'danger',
          title: duplicate ? t('categories.restoreFailed') : t(ui.messageKey),
          description: duplicate
            ? t(`categories.restoreDuplicate.${kindOf(category)}`)
            : uiErrorText(t, ui),
          requestId: ui.requestId,
        });
      } finally {
        setRestoring(null);
      }
    };
    return [
      {
        id: 'name',
        header: t('categories.columns.name'),
        cell: (row) => (
          <span className={row.archived_at ? 'text-muted' : undefined}>
            {row.name}
            {row.archived_at ? ` (${t('common.archived')})` : ''}
          </span>
        ),
      },
      {
        id: 'kind',
        header: t('categories.columns.kind'),
        cell: (row) => t(`categories.kinds.${kindOf(row)}`),
      },
      {
        id: 'prefix',
        header: t('categories.columns.prefix'),
        mono: true,
        cell: (row) => row.tag_prefix ?? '',
      },
      {
        id: 'fields',
        header: t('categories.columns.fields'),
        align: 'end',
        cell: (row) =>
          kindOf(row) === 'asset' ? (
            <Link
              href={`${routes.settings('fields')}?category=${row.id}`}
              className="rounded-sm text-primary-text underline underline-offset-2"
            >
              {fieldCounts.get(row.id) ?? 0}
            </Link>
          ) : (
            <span className="text-muted" title={t('categories.noFields')}>
              <span aria-hidden>{'-'}</span>
              <span className="sr-only">{t('categories.noFields')}</span>
            </span>
          ),
      },
      {
        id: 'description',
        header: t('categories.columns.description'),
        cell: (row) => row.description ?? '',
      },
      {
        id: 'actions',
        header: t('common.actions'),
        srOnlyHeader: true,
        align: 'end',
        cell: (row) =>
          !manage ? null : row.archived_at ? (
            <Button
              size="sm"
              loading={restoring === row.id}
              onClick={() => void restore(row)}
              aria-label={t('categories.restoreLabel', { name: row.name })}
            >
              {t('categories.restore')}
            </Button>
          ) : (
            <span className="inline-flex gap-1">
              <Button
                size="sm"
                onClick={() => void editor.openEdit(row.id)}
                aria-label={t('categories.editLabel', { name: row.name })}
              >
                {t('common.edit')}
              </Button>
              <Button
                size="sm"
                onClick={() => setArchiving(row)}
                aria-label={t('categories.archiveLabel', { name: row.name })}
              >
                {t('common.archive')}
              </Button>
            </span>
          ),
      },
    ];
  }, [t, manage, fieldCounts, editor, restoring, invalidate, toast]);

  const editing = editor.target?.kind === 'edit' ? editor.target.versioned : undefined;
  const kindOptions = KINDS.map((k) => ({ value: k, label: t(`categories.kinds.${k}`) }));

  const formFields: FormFieldSpec[] = [
    { name: 'name', label: t('categories.form.name'), kind: 'text', required: true },
    {
      name: 'kind',
      label: t('categories.form.kind'),
      kind: 'select',
      required: !editing,
      // fixed at creation: shown read-only when editing, and never sent in the PATCH
      disabled: !!editing,
      hint: editing ? t('categories.form.kindFixed') : t('categories.form.kindHint'),
      options: kindOptions,
    },
    {
      name: 'tag_prefix',
      label: t('categories.form.prefix'),
      kind: 'text',
      hint: t('categories.form.prefixHint'),
      mono: true,
      // automatic asset tags: only asset categories have a prefix
      visible: (values) => values.kind === 'asset',
    },
    { name: 'description', label: t('categories.form.description'), kind: 'textarea' },
  ];

  return (
    <>
      <SectionHeader
        section="categories"
        title={t('settings.sections.categories')}
        description={t('categories.description')}
        actions={
          <>
            <div className="w-40">
              <Select
                aria-label={t('categories.filterKind')}
                value={kindFilter}
                onValueChange={setKindFilter}
                options={[{ value: ALL, label: t('categories.allKinds') }, ...kindOptions]}
              />
            </div>
            <Checkbox
              label={t('common.showArchived')}
              checked={showArchived}
              onCheckedChange={(v) => setShowArchived(v === true)}
            />
            {manage ? (
              <Button variant="primary" onClick={editor.openNew}>
                <Plus aria-hidden className="size-4" />
                {t('categories.new')}
              </Button>
            ) : null}
          </>
        }
      />
      {categories.error ? (
        <Banner tone="danger">{t('common.loadFailed')}</Banner>
      ) : (
        <DataTable
          label={t('categories.tableLabel')}
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          loading={categories.isLoading}
          empty={
            <EmptyState
              icon={Layers}
              title={t('categories.emptyTitle')}
              description={t('categories.emptyDescription')}
            />
          }
        />
      )}
      <p className="mt-3 text-sm text-muted">{t('categories.fieldsNote')}</p>
      {sharedFields > 0 ? (
        <p className="mt-1 text-sm text-muted">
          {t('categories.sharedFields', { count: sharedFields })}
        </p>
      ) : null}

      <FormDialog
        open={editor.target !== null}
        onOpenChange={(open) => !open && editor.close()}
        title={editing ? t('categories.editTitle') : t('categories.new')}
        fields={formFields}
        initial={{
          name: editing?.value.name ?? '',
          kind: editing ? kindOf(editing.value) : 'asset',
          tag_prefix: editing?.value.tag_prefix ?? '',
          description: editing?.value.description ?? '',
        }}
        submitLabel={editing ? t('common.save') : t('categories.create')}
        onSubmit={async (values) => {
          const kind = (editing ? kindOf(editing.value) : values.kind) as CategoryKind;
          const body = {
            name: String(values.name).trim(),
            ...(kind === 'asset' ? { tag_prefix: String(values.tag_prefix).trim() || null } : {}),
            description: String(values.description).trim() || null,
          };
          if (editing) await categoriesApi.update(editing.value.id, body, editing.etag);
          else await categoriesApi.create({ ...body, kind });
          await invalidate();
        }}
      />

      <ArchiveCategoryDialog
        category={archiving}
        onClose={() => setArchiving(null)}
        onArchive={async (category) => {
          // Errors stay in the dialog: a 409 says which records still use the category.
          await categoriesApi.archive(category.id);
          await invalidate();
          toast({ variant: 'success', title: t('categories.archived') });
        }}
      />
    </>
  );
}

/**
 * Says how many assets (accessories, consumables: by the category's kind) use the category before
 * archiving; the API refuses while any do.
 */
function ArchiveCategoryDialog({
  category,
  onClose,
  onArchive,
}: {
  category: Category | null;
  onClose: () => void;
  onArchive: (category: Category) => Promise<void>;
}) {
  const t = useT();
  const kind = category ? kindOf(category) : 'asset';
  const usage = useQuery({
    queryKey: ['category-usage', kind, category?.id],
    queryFn: async () => {
      const id = category!.id;
      const list =
        kind === 'accessory'
          ? await accessoriesApi.list({ category_id: id, limit: 1, include_total: true })
          : kind === 'consumable'
            ? await consumablesApi.list({ category_id: id, limit: 1, include_total: true })
            : kind === 'license'
              ? await licensesApi.list({ category_id: id, limit: 1, include_total: true })
              : await assetsApi.list({ category_id: [id], limit: 1, include_total: true });
      return list.page.total ?? 0;
    },
    enabled: !!category,
  });
  const count = usage.data ?? 0;
  const impact =
    kind === 'accessory'
      ? count > 0
        ? t('categories.impactAccessories', { count })
        : t('categories.impactAccessoriesUnused')
      : kind === 'consumable'
        ? count > 0
          ? t('categories.impactConsumables', { count })
          : t('categories.impactConsumablesUnused')
        : kind === 'license'
          ? count > 0
            ? t('categories.impactLicenses', { count })
            : t('categories.impactLicensesUnused')
          : count > 0
            ? t('categories.impactInUse', { count })
            : t('categories.impactUnused');
  return (
    <ConfirmDialog
      open={category !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t('categories.archiveTitle', { name: category?.name ?? '' })}
      description={t(`categories.archiveDescription.${kind}`)}
      confirmLabel={t('common.archive')}
      destructive
      onConfirm={async () => {
        if (category) await onArchive(category);
      }}
    >
      <p role="status" className="rounded-md bg-sunken p-3 text-base">
        {usage.isLoading ? t('common.loading') : impact}
      </p>
    </ConfirmDialog>
  );
}
