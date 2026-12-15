'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { FormDialog, type FormFieldSpec, type FormValues } from '@/components/registry/form-dialog';
import { LocationPicker } from '@/components/registry/location-picker';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { categoriesApi } from '@/lib/registry/api';
import { useLookups } from '@/lib/registry/queries';
import type { Category } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import {
  accessoriesApi,
  consumablesApi,
  type Accessory,
  type Consumable,
  type StockKind,
} from '@/lib/stock/api';
import { parseCount } from '@/lib/stock/helpers';
import { useStockCategories } from './stock-parts';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export type StockItem =
  | { kind: 'accessory'; value: Accessory; etag: string | undefined }
  | { kind: 'consumable'; value: Consumable; etag: string | undefined };

/**
 * Create or edit an accessory or a consumable (M2-ACC-04). A new consumable can start with a
 * quantity on hand (recorded as the first "receive" of its history); the quantity of an existing
 * one changes only through stock movements, and an accessory's total only through its form.
 */
export function StockFormDialog({
  open,
  onOpenChange,
  kind,
  item,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: StockKind;
  /** The item being edited; none creates a new one. */
  item?: StockItem;
  onSaved?: (id: string) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const lookups = useLookups();
  const categories = useStockCategories(kind);
  const editing = !!item;
  const current = item?.value;
  const auth = useAuth();
  const scoped = !!auth.locationScope;
  const manageCatalog = auth.can('catalog:manage');
  // "New category" (M2-ACC-04): the small dialog is a sibling of this form's dialog, not inside its
  // React tree (a synthetic submit event would bubble through the portal into this form); the
  // category field hands over its setter when the button is pressed.
  const [creatingCategory, setCreatingCategory] = useState(false);
  const selectCategory = useRef<((id: string) => void) | null>(null);
  const noCategories = !!categories.data && categories.data.length === 0;

  const fields = useMemo<FormFieldSpec[]>(() => {
    // one sentence with the link inside it ({link}), wherever the language puts it
    const [createBefore, createAfter] = t('stockForm.noCategoriesCreate', { link: '\u0000' }).split(
      '\u0000',
    );
    const list: FormFieldSpec[] = [
      { name: 'name', label: t('stockForm.name'), kind: 'text', required: true },
      {
        name: 'category_id',
        label: t('stockForm.category'),
        kind: 'custom',
        required: true,
        hint: !noCategories ? (
          t('stockForm.categoryHint')
        ) : manageCatalog ? (
          <>
            {t(`stockForm.noCategories.${kind}`)} {createBefore}
            <Link
              href={routes.settings('categories')}
              className="rounded-sm text-primary-text underline underline-offset-2"
            >
              {t('stockForm.settingsCategories')}
            </Link>
            {createAfter}
          </>
        ) : (
          `${t(`stockForm.noCategories.${kind}`)} ${t('stockForm.noCategoriesAsk')}`
        ),
        render: ({ control, value, set, invalid }) => (
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <Select
                {...control}
                invalid={invalid}
                value={String(value)}
                onValueChange={set}
                options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
            {manageCatalog ? (
              <Button
                type="button"
                className="shrink-0"
                onClick={() => {
                  selectCategory.current = set;
                  setCreatingCategory(true);
                }}
              >
                <Plus aria-hidden className="size-4" />
                {t('stockForm.newCategory')}
              </Button>
            ) : null}
          </div>
        ),
      },
    ];
    if (kind === 'accessory') {
      list.push({
        name: 'qty_total',
        label: t('stockForm.qtyTotal'),
        kind: 'number',
        required: true,
        min: 0,
        hint: t('stockForm.qtyTotalHint'),
      });
    } else {
      if (!editing) {
        list.push({
          name: 'initial_qty',
          label: t('stockForm.initialQty'),
          kind: 'number',
          min: 0,
          hint: t('stockForm.initialQtyHint'),
        });
      }
      list.push({
        name: 'unit',
        label: t('stockForm.unit'),
        kind: 'text',
        hint: t('stockForm.unitHint'),
      });
    }
    list.push(
      {
        name: 'min_qty',
        label: t('stockForm.minQty'),
        kind: 'number',
        min: 0,
        hint: t('stockForm.minQtyHint'),
      },
      {
        name: 'location_id',
        label: t('stockForm.location'),
        kind: 'custom',
        // M2-LOC-03: a location-scoped user keeps stock inside the scope (the API refuses none)
        required: scoped,
        hint: scoped ? t('locationScope.requiredHint') : undefined,
        render: ({ control, value, set, invalid }) => (
          <LocationPicker
            {...control}
            invalid={invalid}
            clearable={!scoped}
            value={String(value)}
            onChange={set}
            placeholder={scoped ? undefined : t('stockForm.none')}
          />
        ),
      },
      {
        name: 'manufacturer_id',
        label: t('stockForm.manufacturer'),
        kind: 'select',
        emptyLabel: t('stockForm.none'),
        options: lookups.manufacturers.map((m) => ({ value: m.id, label: m.name })),
      },
      {
        name: 'vendor_id',
        label: t('stockForm.vendor'),
        kind: 'select',
        emptyLabel: t('stockForm.none'),
        options: lookups.vendors.map((v) => ({ value: v.id, label: v.name })),
      },
      { name: 'model_number', label: t('stockForm.modelNumber'), kind: 'text', mono: true },
    );
    if (kind === 'accessory') {
      list.push({ name: 'purchase_date', label: t('stockForm.purchaseDate'), kind: 'date' });
    }
    list.push({ name: 'notes', label: t('stockForm.notes'), kind: 'textarea' });
    return list;
  }, [
    t,
    kind,
    editing,
    categories.data,
    noCategories,
    manageCatalog,
    lookups.manufacturers,
    lookups.vendors,
    scoped,
  ]);

  const initial = useMemo<FormValues>(
    () => ({
      name: current?.name ?? '',
      category_id: current?.category_id ?? '',
      qty_total:
        kind === 'accessory' ? String((current as Accessory | undefined)?.qty_total ?? 0) : '',
      initial_qty: '0',
      unit: kind === 'consumable' ? ((current as Consumable | undefined)?.unit ?? 'each') : '',
      min_qty: String(current?.min_qty ?? 0),
      location_id: current?.location_id ?? '',
      manufacturer_id: current?.manufacturer_id ?? '',
      vendor_id: current?.vendor_id ?? '',
      model_number: current?.model_number ?? '',
      purchase_date:
        kind === 'accessory' ? ((current as Accessory | undefined)?.purchase_date ?? '') : '',
      notes: current?.notes ?? '',
    }),
    [current, kind],
  );

  const submit = async (values: FormValues) => {
    const name = text(values.name);
    const count = (key: string) => parseCount(String(values[key] ?? '')) ?? 0;
    const common = {
      name,
      category_id: String(values.category_id),
      min_qty: count('min_qty'),
      location_id: text(values.location_id) || null,
      manufacturer_id: text(values.manufacturer_id) || null,
      vendor_id: text(values.vendor_id) || null,
      model_number: text(values.model_number) || null,
      notes: text(values.notes) || null,
    };
    let id: string;
    if (kind === 'accessory') {
      const body = {
        ...common,
        qty_total: count('qty_total'),
        purchase_date: text(values.purchase_date) || null,
      };
      const saved = item
        ? await accessoriesApi.update(item.value.id, body, item.etag)
        : await accessoriesApi.create(body);
      id = saved.value.id;
    } else {
      const unit = text(values.unit) || 'each';
      const saved = item
        ? await consumablesApi.update(item.value.id, { ...common, unit }, item.etag)
        : await consumablesApi.create({ ...common, unit, initial_qty: count('initial_qty') });
      id = saved.value.id;
    }
    await client.invalidateQueries({ queryKey: ['stock'] });
    toast({
      variant: 'success',
      title: editing ? t('stockForm.saved', { name }) : t('stockForm.created', { name }),
    });
    onSaved?.(id);
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        size="lg"
        title={
          editing
            ? t('stockForm.editTitle', { name: current?.name ?? '' })
            : kind === 'accessory'
              ? t('stockForm.createTitle.accessory')
              : t('stockForm.createTitle.consumable')
        }
        fields={fields}
        initial={initial}
        submitLabel={editing ? t('stockForm.save') : t('stockForm.create')}
        onSubmit={submit}
      />
      <NewStockCategoryDialog
        open={creatingCategory}
        onOpenChange={setCreatingCategory}
        kind={kind}
        onCreated={(category) => selectCategory.current?.(category.id)}
      />
    </>
  );
}

/**
 * A category of the form's kind, created without leaving the accessory or consumable form: added
 * to the cached list of that kind at once, then selected by the caller.
 */
function NewStockCategoryDialog({
  open,
  onOpenChange,
  kind,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: StockKind;
  onCreated: (category: Category) => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const fields: FormFieldSpec[] = [
    { name: 'name', label: t('stockForm.newCategoryName'), kind: 'text', required: true },
    { name: 'description', label: t('stockForm.newCategoryDescription'), kind: 'textarea' },
  ];
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`stockForm.newCategoryTitle.${kind}`)}
      fields={fields}
      initial={{ name: '', description: '' }}
      submitLabel={t('stockForm.newCategoryCreate')}
      onSubmit={async (values) => {
        const created = await categoriesApi.create({
          name: text(values.name),
          kind,
          description: text(values.description) || null,
        });
        const key = ['lookup', 'categories-of-kind', kind];
        client.setQueryData<Category[]>(key, (list) =>
          [...(list ?? []), created].sort((a, b) => a.name.localeCompare(b.name)),
        );
        void client.invalidateQueries({ queryKey: key });
        onCreated(created);
        toast({
          variant: 'success',
          title: t('stockForm.newCategoryCreated', { name: created.name }),
        });
      }}
    />
  );
}
