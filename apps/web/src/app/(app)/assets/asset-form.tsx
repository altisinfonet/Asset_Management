'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CustomFieldInput } from '@/components/registry/custom-field-input';
import { DepartmentPicker } from '@/components/registry/department-picker';
import { LocationPicker } from '@/components/registry/location-picker';
import { LifecycleStatusHint } from '@/components/lifecycle/status-hint';
import { NoRepairNotice } from '@/components/repairs/no-repair-notice';
import { PhotoField } from '@/components/registry/photo-field';
import { PlanLimitLink } from '@/components/plan/plan-limit-link';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { moneyErrorText, moneyExample } from '@/lib/money';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { scanProblemText, uploadErrorText } from '@/lib/files/messages';
import { useUnsavedPictures } from '@/lib/files/unsaved-pictures';
import { uploadOne, UploadOneError } from '@/lib/files/upload-one';
import { assetsApi, tagTemplateApi } from '@/lib/registry/api';
import { autoTagPrefix } from '@/lib/registry/tags';
import {
  discardedCustom,
  emptyAssetForm,
  formFromAsset,
  mergeEdits,
  photoUpdate,
  pointerToKey,
  toCreateBody,
  toUpdateBody,
  validateAssetForm,
  warrantyBeforePurchase,
  type AssetFormState,
  type FormProblem,
  type PhotoChoice,
} from '@/lib/registry/asset-form';
import { describeProblem, emptyRaw, type RawValue } from '@/lib/registry/custom-fields';
import { mainSiteOf } from '@/lib/registry/locations';
import { type Lookups, useLocations } from '@/lib/registry/queries';
import type { Asset, Versioned } from '@/lib/registry/types';
import { routes } from '@/lib/routes';
import { uiErrorText } from '@/lib/error-text';

const NONE = '__none__';

export type AssetFormMode = 'create' | 'edit' | 'clone';

export interface AssetFormProps {
  mode: AssetFormMode;
  lookups: Lookups;
  /** The asset being edited, or the source of a clone. */
  source?: Versioned<Asset>;
}

/**
 * Create / edit / clone form (WEB-06). Basics, purchase, then the custom fields of the chosen
 * category, rendered from their definitions. Errors show inline and in a summary, `412` offers a
 * merge, "Save and add another" keeps the fields that repeat in bulk entry, Ctrl+Enter saves.
 */
export function AssetForm({ mode, lookups, source }: AssetFormProps) {
  const i18n = useI18n();
  const { t, locale } = i18n;
  const router = useRouter();
  const { me, locationScope, can } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const serialRef = useRef<HTMLInputElement>(null);
  const currency = me?.tenant.base_currency ?? 'USD';
  // the numbering template (Settings > Asset tags), for the prefix the next tag gets (AT-020)
  const tagTemplate = useQuery({
    queryKey: ['settings', 'asset-tag-template'],
    queryFn: () => tagTemplateApi.get(),
    enabled: can('catalog:read'),
    staleTime: 60_000,
  });

  const defaultStatus = lookups.statuses.find((s) => s.is_default && !s.archived_at)?.id ?? '';
  const initial = () => {
    if (!source) return emptyAssetForm(defaultStatus);
    return formFromAsset(source.value, lookups.fields, { clone: mode === 'clone', locale });
  };
  const [state, setState] = useState<AssetFormState>(initial);
  /** What the form looked like when it was loaded (or last reloaded): the base of the 412 merge. */
  const [base, setBase] = useState<{ asset?: Versioned<Asset>; form: AssetFormState }>(() => ({
    asset: source,
    form: initial(),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  /** ED-77: the plan refused the asset; the banner links to the plans. */
  const [planError, setPlanError] = useState<UiError | null>(null);
  const [saving, setSaving] = useState<'save' | 'another' | null>(null);
  const [stale, setStale] = useState(false);
  const [pendingCategory, setPendingCategory] = useState<{ id: string; dropped: string[] } | null>(
    null,
  );
  const [duplicates, setDuplicates] = useState<Record<string, Asset | undefined>>({});
  /** The Photo field (ED-46): applied on save; a new asset's file is uploaded once it exists. */
  const [photo, setPhoto] = useState<PhotoChoice>({ kind: 'keep' });
  const [photoBusy, setPhotoBusy] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  /** ED-48: the pictures uploaded in this session that are not saved; deleted when the form is left. */
  const unsaved = useUnsavedPictures();

  // Reveal the status default once the lookups have loaded (create only).
  useEffect(() => {
    if (mode === 'create' && !state.status_id && defaultStatus) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- adopt the default once known
      setState((s) => ({ ...s, status_id: defaultStatus }));
    }
  }, [mode, defaultStatus, state.status_id]);

  // 0.8.6 (B.127): a new asset starts at the organisation's main site (head office), once, when there is one the
  // user can see; a cleared or changed field is left alone (the API itself never fills a location in)
  const locationList = useLocations();
  const mainSite = mode === 'create' ? mainSiteOf(locationList.data) : undefined;
  const [mainSiteOffered, setMainSiteOffered] = useState(false);
  useEffect(() => {
    if (!mainSite || mainSiteOffered) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- adopt the default once known
    setMainSiteOffered(true);
    setState((s) => (s.location_id ? s : { ...s, location_id: mainSite.id }));
  }, [mainSite, mainSiteOffered]);

  const fields = lookups.fieldsFor(state.category_id);
  /** The currency of the cost and the residual value (an asset keeps the one it was bought in). */
  const costCurrency = source?.value.purchase_cost?.currency ?? currency;
  const chosenModel = lookups.modelById.get(state.model_id);
  const models = lookups.models.filter(
    (m) => !m.archived_at && (!state.category_id || m.category_id === state.category_id),
  );

  const set = <K extends keyof AssetFormState>(key: K, value: AssetFormState[K]) => {
    setState((s) => ({ ...s, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e));
  };
  const setCustom = (key: string, value: RawValue) => {
    setState((s) => ({ ...s, custom: { ...s.custom, [key]: value } }));
    setErrors((e) => (e[`cf:${key}`] ? { ...e, [`cf:${key}`]: '' } : e));
  };

  const applyCategory = (categoryId: string) => {
    setState((s) => {
      const nextFields = lookups.fieldsFor(categoryId);
      const custom: Record<string, RawValue> = {};
      for (const def of nextFields) custom[def.key] = s.custom[def.key] ?? emptyRaw(def);
      const modelStillFits = lookups.modelById.get(s.model_id)?.category_id === categoryId;
      return { ...s, category_id: categoryId, model_id: modelStillFits ? s.model_id : '', custom };
    });
    setErrors({});
    setPendingCategory(null);
  };

  const changeCategory = (categoryId: string) => {
    const dropped = discardedCustom(
      state,
      lookups.fieldsFor(categoryId),
      lookups.fieldsFor(state.category_id),
    );
    if (dropped.length > 0)
      setPendingCategory({ id: categoryId, dropped: dropped.map((d) => d.label) });
    else applyCategory(categoryId);
  };

  const chooseModel = (modelId: string) => {
    set('model_id', modelId);
  };

  /** Warn (not block) when a typed tag or serial already belongs to another asset. */
  const checkDuplicate = async (kind: 'tag' | 'serial', value: string) => {
    const v = value.trim();
    if (!v || (kind === 'tag' && state.tagMode === 'auto')) {
      setDuplicates((d) => ({ ...d, [kind]: undefined }));
      return;
    }
    try {
      const page = await assetsApi.list({ [kind]: v, archived: 'include', limit: 1 });
      const found = page.data.find((a) => a.id !== source?.value.id || mode === 'clone');
      setDuplicates((d) => ({ ...d, [kind]: found }));
    } catch {
      setDuplicates((d) => ({ ...d, [kind]: undefined }));
    }
  };

  const messageFor = (problem: FormProblem['problem']): string =>
    problem === 'required'
      ? t('form.required')
      : problem === 'cost'
        ? moneyErrorText(t, state.cost, costCurrency, locale)
        : problem === 'date'
          ? t('customFields.validation.date')
          : problem === 'months'
            ? t('depreciation.form.monthsError')
            : problem === 'residual'
              ? moneyErrorText(t, state.residual_value, costCurrency, locale)
              : problem === 'residualNoCost'
                ? t('depreciation.form.residualNoCost')
                : problem === 'residualAboveCost'
                  ? t('depreciation.form.residualAboveCost')
                  : describeProblem(problem, t);

  const labelOf = (key: string): string =>
    key.startsWith('cf:')
      ? (lookups.fields.find((f) => f.key === key.slice(3))?.label ?? key)
      : t(`assetForm.fieldNames.${key as 'category_id'}`);

  const focusFirstInvalid = () =>
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );

  const reportErrors = (map: Record<string, string>) => {
    setErrors(map);
    setSummary(
      Object.entries(map)
        .filter(([, m]) => m)
        .map(([key, m]) => `${labelOf(key)}: ${m}`),
    );
    focusFirstInvalid();
  };

  const save = async (another: boolean) => {
    // a photo still uploading or being scanned: the Save buttons wait for it (Ctrl+Enter too)
    if (photoBusy) return;
    setFormError(null);
    setPlanError(null);
    setStale(false);
    const problems = validateAssetForm(state, fields, { currency: costCurrency, locale });
    // M2-LOC-03: a location-scoped user keeps every asset inside the scope (the API refuses none)
    if (locationScope && !state.location_id) {
      problems.push({ key: 'location_id', problem: 'required' });
    }
    if (problems.length > 0) {
      reportErrors(Object.fromEntries(problems.map((p) => [p.key, messageFor(p.problem)])));
      return;
    }
    setErrors({});
    setSummary([]);
    setSaving(another ? 'another' : 'save');
    try {
      if (mode === 'edit' && base.asset) {
        const body = {
          ...toUpdateBody(state, fields, base.asset.value, { currency, locale }),
          ...photoUpdate(photo),
        };
        const updated = await assetsApi.update(base.asset.value.id, body, base.asset.etag);
        // the saved pick is the asset's photo now; any other upload of this session goes (ED-48)
        unsaved.saved(photo.kind === 'uploaded' ? photo.attachment.id : null);
        toast({
          variant: 'success',
          title: t('assetForm.updated', { tag: updated.value.asset_tag }),
        });
        await invalidateAssets();
        router.push(routes.assetView(updated.value.id));
        return;
      }
      const body = toCreateBody(state, fields, {
        currency,
        locale,
        modelName: lookups.modelById.get(state.model_id)?.name,
      });
      const created = await assetsApi.create(body);
      // The photo is an attachment OF the asset, so it goes up once the asset exists (ED-46).
      const photoProblem = photo.kind === 'file' ? await addPhoto(created, photo.file) : null;
      await invalidateAssets();
      toast({
        variant: photoProblem ? 'warning' : 'success',
        title: photoProblem
          ? t('assetPhoto.createdWithoutPhoto', {
              tag: created.value.asset_tag,
              reason: photoProblem,
            })
          : t('assetForm.created', { tag: created.value.asset_tag }),
        action: {
          label: t('assetForm.open'),
          onClick: () => router.push(routes.assetView(created.value.id)),
        },
      });
      setPhoto({ kind: 'keep' });
      if (another) {
        // Bulk entry: keep what repeats (category, model, location, purchase info), clear what is unique.
        setState((s) => ({
          ...s,
          name: '',
          tagMode: 'auto',
          asset_tag: '',
          serial: '',
          notes: '',
        }));
        setDuplicates({});
        serialRef.current?.focus();
      } else {
        router.push(routes.assetView(created.value.id));
      }
    } catch (err) {
      const ui = getApi().toUiError(err);
      if (ui.kind === 'stale') {
        setStale(true);
      } else {
        const map: Record<string, string> = {};
        for (const fe of ui.fieldErrors) map[pointerToKey(fe.pointer)] = fe.message;
        if (Object.keys(map).length > 0) reportErrors(map);
        else {
          setFormError(uiErrorText(t, ui));
          setPlanError(ui.planLimit ? ui : null);
        }
        if (ui.kind === 'conflict' && map.asset_tag) void checkDuplicate('tag', state.asset_tag);
      }
    } finally {
      setSaving(null);
    }
  };

  /** Uploads the photo of a just-created asset and sets it; the reason it failed, or null. */
  const addPhoto = async (created: Versioned<Asset>, file: File): Promise<string | null> => {
    setUploadingPhoto(true);
    let uploadedId: string | null = null;
    try {
      const attachment = await uploadOne(file, {
        entityType: 'asset',
        entityId: created.value.id,
        purpose: 'picture',
        onCreated: (row) => {
          uploadedId = row.id;
          unsaved.track(row.id);
        },
      });
      await assetsApi.update(
        created.value.id,
        { image_attachment_id: attachment.id },
        created.etag,
      );
      unsaved.saved(attachment.id);
      return null;
    } catch (err) {
      // ED-48: a photo that could not be set is not left on the new asset (a rejected one is gone already)
      if (uploadedId) unsaved.discard(uploadedId);
      if (err instanceof UploadOneError) {
        if (err.reason === 'storage') return t('files.uploadFailed');
        if (err.reason === 'timeout') return t('assetPhoto.timedOut');
        if (err.reason === 'rejected' && err.attachment) return scanProblemText(t, err.attachment);
        if (err.ui) return uploadErrorText(t, err.ui);
      }
      return uiErrorText(t, getApi().toUiError(err));
    } finally {
      setUploadingPhoto(false);
    }
  };

  /**
   * The list and the cached asset page (`['asset', id]`) with its history, so the page shows the
   * saved values at once (AT-005; as the lifecycle dialogs do). The form's own copy
   * (`['asset-source']`) is never cached.
   */
  const invalidateAssets = async () => {
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
    await queryClient.invalidateQueries({ queryKey: ['asset'] });
    await queryClient.invalidateQueries({ queryKey: ['asset-history'] });
  };

  const reload = async (keep: boolean) => {
    if (!base.asset) return;
    const fresh = await assetsApi.get(base.asset.value.id);
    const freshForm = formFromAsset(fresh.value, lookups.fields, { locale });
    setState(keep ? mergeEdits(base.form, state, freshForm) : freshForm);
    setBase({ asset: fresh, form: freshForm });
    setStale(false);
    setErrors({});
    setSummary([]);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save(false);
  };

  const category = lookups.categoryById.get(state.category_id);
  const autoTagHint = () => {
    const next = autoTagPrefix(tagTemplate.data?.value, category);
    if (next.kind === 'prefix') return t('assetForm.tagAutoHint', { prefix: next.prefix });
    return next.kind === 'from-category'
      ? t('assetForm.tagAutoHintFromCategory')
      : t('assetForm.tagAutoHintNoPrefix');
  };
  const heading =
    mode === 'edit'
      ? t('assetForm.editTitle')
      : mode === 'clone'
        ? t('assetForm.cloneTitle')
        : t('assetForm.newTitle');

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      noValidate
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void save(false);
        }
      }}
      aria-label={heading}
      className="flex max-w-3xl flex-col gap-6"
    >
      {stale ? (
        <Banner
          tone="warning"
          title={t('assetForm.stale.title')}
          action={
            <span className="flex flex-wrap gap-2">
              <Button onClick={() => void reload(true)}>{t('assetForm.stale.keep')}</Button>
              <Button onClick={() => void reload(false)}>{t('assetForm.stale.discard')}</Button>
            </span>
          }
        >
          {t('assetForm.stale.description')}
        </Banner>
      ) : null}
      {formError ? (
        <Banner tone="danger" action={<PlanLimitLink error={planError} />}>
          {formError}
        </Banner>
      ) : null}
      {summary.length > 0 ? (
        <Banner tone="danger" title={t('assetForm.summary', { count: summary.length })}>
          <ul className="list-disc ps-5">
            {summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Banner>
      ) : null}

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t('assetForm.basics')}</legend>
        <Field label={t('assetForm.category')} required error={errors.category_id || undefined}>
          {(c) => (
            <Select
              {...c}
              invalid={!!errors.category_id}
              value={state.category_id}
              placeholder={t('common.choose')}
              onValueChange={changeCategory}
              options={lookups.categories
                .filter((x) => !x.archived_at)
                .map((x) => ({ value: x.id, label: x.name }))}
            />
          )}
        </Field>
        {pendingCategory ? (
          <Banner
            tone="warning"
            title={t('assetForm.categoryChange.title')}
            action={
              <span className="flex gap-2">
                <Button onClick={() => applyCategory(pendingCategory.id)}>
                  {t('assetForm.categoryChange.confirm')}
                </Button>
                <Button onClick={() => setPendingCategory(null)}>
                  {t('assetForm.categoryChange.keep')}
                </Button>
              </span>
            }
          >
            {t('assetForm.categoryChange.description', {
              fields: pendingCategory.dropped.join(', '),
            })}
          </Banner>
        ) : null}
        <Field label={t('assetForm.model')} error={errors.model_id || undefined}>
          {(c) => (
            <Select
              {...c}
              invalid={!!errors.model_id}
              value={state.model_id || NONE}
              disabled={!state.category_id}
              onValueChange={(v) => chooseModel(v === NONE ? '' : v)}
              options={[
                { value: NONE, label: t('common.none') },
                ...models.map((m) => ({
                  value: m.id,
                  label:
                    `${lookups.manufacturerById.get(m.manufacturer_id ?? '')?.name ?? ''} ${m.name}`.trim(),
                })),
              ]}
            />
          )}
        </Field>
        <Field
          label={t('assetForm.name')}
          hint={t('assetForm.nameHint')}
          error={errors.name || undefined}
        >
          {(c) => (
            <Input
              {...c}
              invalid={!!errors.name}
              value={state.name}
              placeholder={lookups.modelById.get(state.model_id)?.name}
              onChange={(e) => set('name', e.target.value)}
            />
          )}
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-base font-medium">{t('assetForm.tag')}</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {(['auto', 'manual'] as const).map((value) => (
              <label
                key={value}
                className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-base"
              >
                <input
                  type="radio"
                  name="tag-mode"
                  value={value}
                  checked={state.tagMode === value}
                  onChange={() => {
                    set('tagMode', value);
                    if (value === 'auto') set('asset_tag', '');
                  }}
                  className="size-4 accent-[var(--color-primary)]"
                />
                {value === 'auto' ? t('assetForm.tagAuto') : t('assetForm.tagManual')}
              </label>
            ))}
          </div>
          {state.tagMode === 'manual' ? (
            <Field
              label={t('assetForm.tagValue')}
              required
              hint={duplicateHint(
                duplicates.tag,
                t('assetForm.duplicateTag'),
                t('assetForm.openExisting'),
              )}
              error={errors.asset_tag || undefined}
            >
              {(c) => (
                <Input
                  {...c}
                  className="font-tag"
                  invalid={!!errors.asset_tag}
                  value={state.asset_tag}
                  onChange={(e) => set('asset_tag', e.target.value)}
                  onBlur={(e) => void checkDuplicate('tag', e.target.value)}
                />
              )}
            </Field>
          ) : (
            <p className="text-sm text-muted">{autoTagHint()}</p>
          )}
        </fieldset>

        <Field
          label={t('assetForm.serial')}
          hint={duplicateHint(
            duplicates.serial,
            t('assetForm.duplicateSerial'),
            t('assetForm.openExisting'),
          )}
          error={errors.serial || undefined}
        >
          {(c) => (
            <Input
              {...c}
              ref={serialRef}
              className="font-tag"
              invalid={!!errors.serial}
              value={state.serial}
              onChange={(e) => set('serial', e.target.value)}
              onBlur={(e) => void checkDuplicate('serial', e.target.value)}
            />
          )}
        </Field>
        {/* the photo is an attachment: without `attachment:write` the field is left out */}
        {can('attachment:write') ? (
          <PhotoField
            assetId={mode === 'edit' ? base.asset?.value.id : undefined}
            currentId={mode === 'edit' ? (base.asset?.value.image_attachment_id ?? null) : null}
            assetName={
              [base.asset?.value.asset_tag, state.name || base.asset?.value.name]
                .filter(Boolean)
                .join(' ') || t('assetForm.newTitle')
            }
            value={photo}
            onChange={(next) => {
              setPhoto(next);
              setErrors((e) => (e.image_attachment_id ? { ...e, image_attachment_id: '' } : e));
            }}
            onBusyChange={setPhotoBusy}
            unsaved={unsaved}
            error={errors.image_attachment_id || undefined}
            disabled={saving !== null}
          />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('assetForm.status')} required error={errors.status_id || undefined}>
            {(c) => (
              <Select
                {...c}
                invalid={!!errors.status_id}
                value={state.status_id}
                placeholder={t('common.choose')}
                onValueChange={(v) => set('status_id', v)}
                options={lookups.statuses
                  .filter((s) => !s.archived_at)
                  .map((s) => ({ value: s.id, label: s.name }))}
              />
            )}
          </Field>
          <Field
            label={t('assetForm.location')}
            required={!!locationScope}
            hint={
              mainSite && state.location_id === mainSite.id
                ? t('assetForm.mainSiteHint', { name: mainSite.name })
                : locationScope
                  ? t('locationScope.requiredHint')
                  : undefined
            }
            error={errors.location_id || undefined}
          >
            {(c) => (
              <LocationPicker
                {...c}
                invalid={!!errors.location_id}
                // no "none" for a location-scoped user: the API requires a location in scope
                clearable={!locationScope}
                value={state.location_id}
                placeholder={locationScope ? undefined : t('common.none')}
                onChange={(id) => set('location_id', id)}
              />
            )}
          </Field>
          <Field
            label={t('assetForm.department')}
            hint={t('assetForm.departmentHint')}
            error={errors.department_id || undefined}
          >
            {(c) => (
              <DepartmentPicker
                {...c}
                invalid={!!errors.department_id}
                clearable
                value={state.department_id}
                placeholder={t('assetForm.noDepartment')}
                onChange={(id) => set('department_id', id)}
              />
            )}
          </Field>
        </div>
        {mode === 'edit' && base.asset && !base.asset.value.archived_at ? (
          <NoRepairNotice
            asset={{ id: base.asset.value.id, asset_tag: base.asset.value.asset_tag }}
            statusId={state.status_id}
            variant="inline"
            // the repair moved the asset's status: take the new version, keep what was typed
            onLogged={() => void reload(true)}
          />
        ) : null}
        {mode === 'edit' && base.asset && !base.asset.value.archived_at ? (
          <LifecycleStatusHint
            asset={base.asset.value}
            etag={base.asset.etag}
            statusId={state.status_id}
            // the action changed the asset: show it rather than a form with a stale version
            onDone={() => router.push(routes.assetView(base.asset!.value.id))}
          />
        ) : null}
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t('assetForm.purchase')}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('assetForm.purchaseDate')} error={errors.purchase_date || undefined}>
            {(c) => (
              <Input
                {...c}
                type="date"
                invalid={!!errors.purchase_date}
                value={state.purchase_date}
                onChange={(e) => set('purchase_date', e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('assetForm.costWithCurrency', {
              currency: costCurrency,
            })}
            error={errors.cost || undefined}
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                placeholder={moneyExample(costCurrency, locale)}
                invalid={!!errors.cost}
                value={state.cost}
                onChange={(e) => set('cost', e.target.value)}
              />
            )}
          </Field>
          <Field label={t('assetForm.vendor')} error={errors.vendor_id || undefined}>
            {(c) => (
              <Select
                {...c}
                invalid={!!errors.vendor_id}
                value={state.vendor_id || NONE}
                onValueChange={(v) => set('vendor_id', v === NONE ? '' : v)}
                options={[
                  { value: NONE, label: t('common.none') },
                  ...lookups.vendors
                    .filter((v) => !v.archived_at)
                    .map((v) => ({ value: v.id, label: v.name })),
                ]}
              />
            )}
          </Field>
          <Field label={t('assetForm.orderNumber')} error={errors.order_number || undefined}>
            {(c) => (
              <Input
                {...c}
                invalid={!!errors.order_number}
                value={state.order_number}
                onChange={(e) => set('order_number', e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('assetForm.warrantyEnd')}
            error={errors.warranty_end || undefined}
            hint={warrantyBeforePurchase(state) ? t('assetForm.warrantyBeforePurchase') : undefined}
          >
            {(c) => (
              <Input
                {...c}
                type="date"
                invalid={!!errors.warranty_end}
                value={state.warranty_end}
                onChange={(e) => set('warranty_end', e.target.value)}
              />
            )}
          </Field>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-md font-semibold">{t('depreciation.form.legend')}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('depreciation.form.months')}
            error={errors.depreciation_months || undefined}
            hint={
              chosenModel?.default_depreciation_months != null
                ? t('depreciation.form.monthsHintModel', {
                    count: chosenModel.default_depreciation_months,
                  })
                : t('depreciation.form.monthsHintNone')
            }
          >
            {(c) => (
              <Input
                {...c}
                inputMode="numeric"
                invalid={!!errors.depreciation_months}
                value={state.depreciation_months}
                onChange={(e) => set('depreciation_months', e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('depreciation.form.residual', { currency: costCurrency })}
            error={errors.residual_value || undefined}
            hint={
              chosenModel?.residual_percent != null
                ? t('depreciation.form.residualHintModel', {
                    percent: i18n.formatNumber(chosenModel.residual_percent),
                  })
                : t('depreciation.form.residualHint')
            }
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                placeholder={moneyExample(costCurrency, locale)}
                invalid={!!errors.residual_value}
                value={state.residual_value}
                onChange={(e) => set('residual_value', e.target.value)}
              />
            )}
          </Field>
        </div>
      </fieldset>

      {state.category_id ? (
        <fieldset className="flex flex-col gap-4" data-testid="custom-fields">
          <legend className="mb-2 text-md font-semibold">
            {t('assetForm.customFields', { category: category?.name ?? '' })}
          </legend>
          {fields.length === 0 ? (
            <p className="text-base text-muted">{t('assetForm.noCustomFields')}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map((def) => (
                <CustomFieldInput
                  key={def.id}
                  def={def}
                  value={state.custom[def.key]}
                  onChange={(v) => setCustom(def.key, v)}
                  error={errors[`cf:${def.key}`] || undefined}
                />
              ))}
            </div>
          )}
        </fieldset>
      ) : null}

      <Field label={t('assetForm.notes')} error={errors.notes || undefined}>
        {(c) => (
          <Textarea
            {...c}
            invalid={!!errors.notes}
            value={state.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        )}
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          loading={saving === 'save'}
          disabled={saving !== null || photoBusy}
        >
          {t('common.save')}
        </Button>
        {mode !== 'edit' ? (
          <Button
            loading={saving === 'another'}
            disabled={saving !== null || photoBusy}
            onClick={() => void save(true)}
          >
            {t('assetForm.saveAndAdd')}
          </Button>
        ) : null}
        <Button asChild>
          <Link
            href={mode === 'edit' && source ? routes.assetView(source.value.id) : routes.assets}
          >
            {t('common.cancel')}
          </Link>
        </Button>
        {uploadingPhoto ? (
          <span role="status" className="text-sm text-muted">
            {t('assetPhoto.uploading')}
          </span>
        ) : null}
        <span className="ms-auto text-sm text-muted">{t('assetForm.saveShortcut')}</span>
      </div>
    </form>
  );
}

function duplicateHint(existing: Asset | undefined, message: string, linkLabel: string): ReactNode {
  if (!existing) return undefined;
  return (
    <>
      {message}{' '}
      <Link
        href={routes.assetView(existing.id)}
        className="text-primary-text underline underline-offset-2"
      >
        {linkLabel}
      </Link>
    </>
  );
}
