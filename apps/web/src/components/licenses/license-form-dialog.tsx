'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { FormDialog, type FormFieldSpec, type FormValues } from '@/components/registry/form-dialog';
import { useNewManufacturer } from '@/components/registry/new-manufacturer';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { licensesApi, type License, type LicenseCreate } from '@/lib/licenses/api';
import { moneyErrorText, moneyExample, moneyInputValue, parseMoney } from '@/lib/money';
import { categoriesApi, fetchAll } from '@/lib/registry/api';
import { useLookups } from '@/lib/registry/queries';
import type { Category } from '@/lib/registry/types';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Licence-kind categories (the form's category choice). */
export function useLicenseCategories() {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['lookup', 'categories-of-kind', 'license'],
    queryFn: () =>
      fetchAll<Category>((cursor) =>
        categoriesApi.list({
          limit: 200,
          cursor,
          kind: 'license',
          archived: 'exclude',
          sort: ['name'],
        }),
      ),
    enabled: can('catalog:read'),
    staleTime: 60_000,
  });
}

/**
 * Create or edit a licence (M5-LIC-04). The key is write-only: a new licence may get one; on edit
 * an empty key field keeps the stored key, a typed one replaces it and "Remove" sends `key: null`.
 * The key is never read back into the form.
 */
export function LicenseFormDialog({
  open,
  onOpenChange,
  license,
  etag,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The licence being edited; none creates a new one. */
  license?: License;
  etag?: string;
  onSaved?: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const lookups = useLookups();
  const categories = useLicenseCategories();
  const { me } = useAuth();
  const editing = !!license;
  const currency = license?.purchase_cost?.currency ?? me?.tenant?.base_currency ?? 'USD';
  // "+ New publisher": a publisher is a manufacturer (kept in Settings > Manufacturers)
  const newPublisher = useNewManufacturer('publisher');
  const renderPublisher = newPublisher.renderField;

  const fields = useMemo<FormFieldSpec[]>(
    () => [
      {
        name: 'name',
        label: t('licenseForm.name'),
        kind: 'text',
        required: true,
        maxLength: 200,
        hint: t('licenseForm.nameHint'),
      },
      {
        name: 'seats',
        label: t('licenseForm.seats'),
        kind: 'number',
        required: true,
        min: 0,
        max: 1_000_000,
        hint: t('licenseForm.seatsHint'),
      },
      {
        name: 'expiration_date',
        label: t('licenseForm.expirationDate'),
        kind: 'date',
        hint: t('licenseForm.expirationHint'),
      },
      {
        name: 'key',
        label: t('licenseForm.key'),
        kind: 'custom',
        hint: editing ? t('licenseForm.keyEditHint') : t('licenseForm.keyHint'),
        visible: (values) => values.remove_key !== true,
        render: ({ control, value, set, invalid }) => (
          <Input
            {...control}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={4000}
            invalid={invalid}
            value={String(value)}
            onChange={(event) => set(event.target.value)}
            className="font-tag"
          />
        ),
      },
      ...(editing && license?.has_key
        ? ([
            { name: 'remove_key', label: t('licenseForm.removeKey'), kind: 'checkbox' },
          ] as FormFieldSpec[])
        : []),
      {
        name: 'manufacturer_id',
        label: t('licenseForm.publisher'),
        kind: 'custom',
        render: (ctx) =>
          renderPublisher(
            ctx,
            lookups.manufacturers.map((m) => ({ value: m.id, label: m.name })),
            t('licenseForm.none'),
          ),
      },
      {
        name: 'vendor_id',
        label: t('licenseForm.vendor'),
        kind: 'select',
        emptyLabel: t('licenseForm.none'),
        options: lookups.vendors.map((v) => ({ value: v.id, label: v.name })),
      },
      {
        name: 'category_id',
        label: t('licenseForm.category'),
        kind: 'select',
        emptyLabel: t('licenseForm.none'),
        hint: t('licenseForm.categoryHint'),
        options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
      },
      {
        name: 'order_number',
        label: t('licenseForm.orderNumber'),
        kind: 'text',
        mono: true,
        maxLength: 100,
      },
      { name: 'purchase_date', label: t('licenseForm.purchaseDate'), kind: 'date' },
      {
        name: 'purchase_cost',
        label: t('licenseForm.purchaseCost'),
        kind: 'text',
        hint: t('licenseForm.purchaseCostHint', { currency }),
        placeholder: moneyExample(currency, locale),
        validate: (value) =>
          parseMoney(String(value), currency, locale) === 'invalid'
            ? moneyErrorText(t, String(value), currency, locale)
            : undefined,
      },
      { name: 'licensed_to', label: t('licenseForm.licensedTo'), kind: 'text', maxLength: 200 },
      { name: 'notes', label: t('licenseForm.notes'), kind: 'textarea', maxLength: 10000 },
    ],
    [
      t,
      editing,
      license?.has_key,
      lookups.manufacturers,
      lookups.vendors,
      categories.data,
      currency,
      locale,
      renderPublisher,
    ],
  );

  const initial = useMemo<FormValues>(
    () => ({
      name: license?.name ?? '',
      seats: license ? String(license.seats) : '1',
      expiration_date: license?.expiration_date ?? '',
      key: '',
      remove_key: false,
      manufacturer_id: license?.manufacturer_id ?? '',
      vendor_id: license?.vendor_id ?? '',
      category_id: license?.category_id ?? '',
      order_number: license?.order_number ?? '',
      purchase_date: license?.purchase_date ?? '',
      purchase_cost: moneyInputValue(license?.purchase_cost, locale),
      licensed_to: license?.licensed_to ?? '',
      notes: license?.notes ?? '',
    }),
    [license, locale],
  );

  const submit = async (values: FormValues) => {
    const name = text(values.name);
    const cost = parseMoney(String(values.purchase_cost ?? ''), currency, locale);
    const body: LicenseCreate = {
      name,
      seats: Number(text(values.seats) || '0'),
      expiration_date: text(values.expiration_date) || null,
      manufacturer_id: text(values.manufacturer_id) || null,
      vendor_id: text(values.vendor_id) || null,
      category_id: text(values.category_id) || null,
      order_number: text(values.order_number) || null,
      purchase_date: text(values.purchase_date) || null,
      purchase_cost: cost === 'invalid' ? null : cost,
      licensed_to: text(values.licensed_to) || null,
      notes: text(values.notes) || null,
    };
    // the key is never trimmed (spaces can be part of it) and never sent when left empty
    const key = typeof values.key === 'string' ? values.key : '';
    if (values.remove_key === true) body.key = null;
    else if (key.trim()) body.key = key;
    const saved = license
      ? await licensesApi.update(license.id, body, etag)
      : await licensesApi.create(body);
    await client.invalidateQueries({ queryKey: ['licenses'] });
    toast({
      variant: 'success',
      title: editing ? t('licenseForm.saved', { name }) : t('licenseForm.created', { name }),
    });
    onSaved?.(saved.value.id);
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        size="lg"
        title={
          editing
            ? t('licenseForm.editTitle', { name: license?.name ?? '' })
            : t('licenseForm.createTitle')
        }
        fields={fields}
        initial={initial}
        submitLabel={editing ? t('licenseForm.save') : t('licenseForm.create')}
        onSubmit={submit}
      />
      {newPublisher.dialog}
    </>
  );
}
