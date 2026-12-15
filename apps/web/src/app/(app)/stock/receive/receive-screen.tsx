'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, List, LoaderCircle, PackagePlus, Printer } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useHasLabels, useLabels } from '@/components/labels/labels-provider';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { DepartmentPicker } from '@/components/registry/department-picker';
import { LocationPicker } from '@/components/registry/location-picker';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { uiErrorText } from '@/lib/error-text';
import { moneyErrorText, moneyExample, parseMoney } from '@/lib/money';
import { useLookups } from '@/lib/registry/queries';
import { routes } from '@/lib/routes';
import {
  MAX_RECEIPT_SERIALS,
  MAX_SERIAL_LENGTH,
  localProblems,
  mergeProblems,
  receiptsApi,
  serialIndexOf,
  serialLines,
  type AssetReceipt,
  type AssetReceiptCreate,
  type LineProblem,
  type SerialLine,
} from '@/lib/stock/model-stock';
import { useDebounced } from '@/lib/use-debounced';

const NONE = '__none__';

interface Shared {
  purchase_date: string;
  cost: string;
  vendor_id: string;
  order_number: string;
  location_id: string;
  status_id: string;
  department_id: string;
  notes: string;
}
const EMPTY_SHARED: Shared = {
  purchase_date: '',
  cost: '',
  vendor_id: '',
  order_number: '',
  location_id: '',
  status_id: '',
  department_id: '',
  notes: '',
};

/** The serials the live check sends: each one once, within the contract's limits. */
function checkable(lines: readonly SerialLine[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { serial } of lines) {
    const key = serial.toLowerCase();
    if (seen.has(key) || serial.length > MAX_SERIAL_LENGTH) continue;
    seen.add(key);
    out.push(serial);
    if (out.length === MAX_RECEIPT_SERIALS) break;
  }
  return out;
}

/**
 * Receive units of a model (M2-REG-04, ED-42) on `/stock/receive` (`?model=` preselects it): one
 * serial number per line (a USB scanner types the serial and Enter, which only starts a new line),
 * the details the units share once, a live check of every line (repeats in the list, serial numbers a
 * live asset already has), then one all-or-nothing `POST /v1/asset-receipts`. Its `Idempotency-Key`
 * is kept while the content is unchanged, so retrying after a dropped connection never creates the
 * units twice. Afterwards: print the labels of exactly these assets, or open them in the asset list.
 */
export function ReceiveScreen() {
  const { t } = useI18n();
  const params = useSearchParams();
  const [receipt, setReceipt] = useState<AssetReceipt | null>(null);
  const [modelId, setModelId] = useState(() => params.get('model') ?? '');
  // "Receive more" keeps the model and the shared details: the next box of the same delivery
  const [shared, setShared] = useState<Shared>(EMPTY_SHARED);
  const [round, setRound] = useState(0);

  return (
    <>
      <PageTitle title={t('receive.title')} />
      <PageHeader title={t('receive.title')} description={t('receive.description')} />
      {receipt ? (
        <ReceiptDone
          receipt={receipt}
          onMore={() => {
            setReceipt(null);
            setRound((n) => n + 1);
          }}
        />
      ) : (
        <ReceiveForm
          key={round}
          modelId={modelId}
          onModel={setModelId}
          shared={shared}
          onShared={setShared}
          onDone={setReceipt}
        />
      )}
    </>
  );
}

function ReceiveForm({
  modelId,
  onModel,
  shared,
  onShared,
  onDone,
}: {
  modelId: string;
  onModel: (id: string) => void;
  shared: Shared;
  onShared: (next: Shared) => void;
  onDone: (receipt: AssetReceipt) => void;
}) {
  const { t, locale } = useI18n();
  const { me, locationScope, can } = useAuth();
  const lookups = useLookups();
  const client = useQueryClient();
  const serialsId = useId();
  const keeper = useRef(createKeyKeeper());
  const currency = me?.tenant.base_currency ?? 'USD';
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitProblems, setSubmitProblems] = useState<LineProblem[]>([]);
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const defaultStatus = lookups.statuses.find((s) => s.is_default && !s.archived_at)?.id ?? '';
  const statusId = shared.status_id || defaultStatus;
  const set = <K extends keyof Shared>(key: K, value: Shared[K]) => {
    onShared({ ...shared, [key]: value });
    setErrors((current) => (current[key] ? { ...current, [key]: '' } : current));
  };

  const lines = useMemo(() => serialLines(text), [text]);
  const local = useMemo(() => localProblems(lines), [lines]);
  const debouncedText = useDebounced(text, 400);
  const toCheck = useMemo(() => checkable(serialLines(debouncedText)), [debouncedText]);
  const check = useQuery({
    queryKey: ['receipt-check', toCheck],
    queryFn: () => receiptsApi.check(toCheck),
    enabled: toCheck.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
  });
  // the server's answers by serial, so lines typed since the last check keep their verdict
  const taken = useMemo(() => {
    const map = new Map<string, { message: string; assetId: string | null }>();
    for (const problem of check.data ?? []) {
      if (problem.code === 'serial-taken') {
        map.set(problem.serial.toLowerCase(), {
          message: problem.message,
          assetId: problem.asset_id,
        });
      }
    }
    return map;
  }, [check.data]);
  const serverProblems = useMemo<LineProblem[]>(
    () =>
      lines.flatMap(({ serial, line }) => {
        const hit = taken.get(serial.toLowerCase());
        return hit
          ? [
              {
                line,
                serial,
                code: 'serial-taken' as const,
                message: hit.message,
                assetId: hit.assetId,
              },
            ]
          : [];
      }),
    [lines, taken],
  );
  const problems = mergeProblems(local, submitProblems, serverProblems);
  const tooMany = lines.length > MAX_RECEIPT_SERIALS;
  const checking = check.isFetching || debouncedText !== text;

  const models = lookups.models.filter((m) => !m.archived_at);
  const modelOptions = models.map((m) => {
    const maker = lookups.manufacturerById.get(m.manufacturer_id ?? '')?.name;
    const category = lookups.categoryById.get(m.category_id)?.name;
    return {
      value: m.id,
      label: maker ? `${maker} ${m.name}` : m.name,
      description: [category, m.model_number].filter(Boolean).join(' - ') || undefined,
    };
  });
  const statuses = lookups.statuses.filter((s) => !s.archived_at && s.state_type !== 'deployed');

  const problemText = (problem: LineProblem) =>
    problem.message ||
    (problem.code === 'too-long'
      ? t('receive.tooLong', { serial: problem.serial })
      : t('receive.duplicate', { serial: problem.serial }));

  const blocked = !modelId || lines.length === 0 || tooMany || problems.length > 0;

  const submit = async () => {
    setFormError(null);
    const next: Record<string, string> = {};
    if (!modelId) next.model_id = t('receive.chooseModel');
    if (lines.length === 0) next.serials = t('receive.noSerials');
    const cost = parseMoney(shared.cost, currency, locale);
    if (cost === 'invalid') next.cost = moneyErrorText(t, shared.cost, currency, locale);
    if (locationScope && !shared.location_id) next.location_id = t('form.required');
    if (Object.values(next).some(Boolean) || blocked) {
      setErrors(next);
      return;
    }
    const body: AssetReceiptCreate = {
      model_id: modelId,
      serials: lines.map((entry) => entry.serial),
      ...(statusId ? { status_id: statusId } : {}),
      ...(shared.location_id ? { location_id: shared.location_id } : {}),
      ...(shared.department_id ? { department_id: shared.department_id } : {}),
      ...(shared.vendor_id ? { vendor_id: shared.vendor_id } : {}),
      ...(shared.purchase_date ? { purchase_date: shared.purchase_date } : {}),
      ...(cost && cost !== 'invalid' ? { purchase_cost: cost } : {}),
      ...(shared.order_number.trim() ? { order_number: shared.order_number.trim() } : {}),
      ...(shared.notes.trim() ? { notes: shared.notes.trim() } : {}),
    };
    // the same content keeps its key (a retry replays the first answer); a change gets a new one
    const key = keeper.current.keyFor(body);
    setSaving(true);
    try {
      const created = await receiptsApi.create(body, key);
      keeper.current.renew();
      await Promise.all([
        client.invalidateQueries({ queryKey: ['assets'] }),
        client.invalidateQueries({ queryKey: ['model-stock'] }),
        client.invalidateQueries({ queryKey: ['dashboard'] }),
        client.invalidateQueries({ queryKey: ['notifications'] }),
      ]);
      onDone(created);
    } catch (err) {
      const ui = getApi().toUiError(err);
      const onLines: LineProblem[] = [];
      const fields: Record<string, string> = {};
      const rest: string[] = [];
      for (const fieldError of ui.fieldErrors) {
        const index = serialIndexOf(fieldError.pointer);
        const entry = index === null ? undefined : lines[index];
        if (entry) {
          onLines.push({
            line: entry.line,
            serial: entry.serial,
            code: fieldError.code === 'duplicate' ? 'duplicate' : 'serial-taken',
            message: fieldError.message,
          });
          continue;
        }
        const name = fieldError.pointer.replace(/^\//, '').split('/')[0] ?? '';
        if (name === 'purchase_cost') fields.cost = fieldError.message;
        else if (name && name !== 'serials' && name in { ...EMPTY_SHARED, model_id: '' }) {
          fields[name] = fieldError.message;
        } else rest.push(fieldError.message);
      }
      setSubmitProblems(onLines);
      setErrors(fields);
      if (onLines.length === 0 && Object.keys(fields).length === 0) {
        setFormError({
          message: rest.length > 0 ? rest.join(' ') : uiErrorText(t, ui),
          requestId: ui.requestId,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit();
  };
  // A scanner ends each serial with Enter: in the textarea that is a new line; in a single-line
  // field it must not send the form either.
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    const target = event.target as HTMLElement;
    if (event.key === 'Enter' && target instanceof HTMLInputElement) event.preventDefault();
  };

  const counterId = `${serialsId}-count`;
  const problemsId = `${serialsId}-problems`;

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
      aria-label={t('receive.title')}
      className="flex max-w-3xl flex-col gap-6"
    >
      {formError ? (
        <Banner tone="danger" title={t('receive.failed')}>
          {formError.message}
          {formError.requestId ? (
            <span className="block text-sm">
              {t('toast.requestId', { id: formError.requestId })}
            </span>
          ) : null}
        </Banner>
      ) : null}

      <Field label={t('receive.model')} required error={errors.model_id || undefined}>
        {(control) => (
          <Combobox
            {...control}
            invalid={!!errors.model_id}
            options={modelOptions}
            value={modelId || null}
            loading={lookups.loading}
            placeholder={t('receive.modelPlaceholder')}
            emptyText={t('receive.noModels')}
            loadingText={t('common.loading')}
            onValueChange={(value) => {
              onModel(value ?? '');
              setErrors((current) => ({ ...current, model_id: '' }));
            }}
          />
        )}
      </Field>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={serialsId} className="text-base font-medium text-text">
          {t('receive.serials')}
        </label>
        <Textarea
          id={serialsId}
          rows={10}
          spellCheck={false}
          autoComplete="off"
          aria-required
          aria-invalid={problems.length > 0 || tooMany || !!errors.serials ? true : undefined}
          aria-describedby={`${counterId} ${problemsId} ${serialsId}-hint`}
          className="font-tag"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setSubmitProblems([]);
            setErrors((current) => ({ ...current, serials: '' }));
          }}
        />
        <p id={`${serialsId}-hint`} className="text-sm text-muted">
          {t('receive.serialsHint')}
        </p>
        <p
          id={counterId}
          role="status"
          aria-live="polite"
          data-testid="serial-count"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
        >
          <span className={tooMany ? 'font-semibold text-danger-text' : 'font-semibold'}>
            {t('receive.count', { count: lines.length })}
          </span>
          <span className="text-muted">{t('receive.limit')}</span>
          {checking && toCheck.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-muted">
              <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
              {t('receive.checking')}
            </span>
          ) : null}
        </p>
        <div id={problemsId}>
          {tooMany ? (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
              <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
              {t('receive.tooMany', { count: lines.length - MAX_RECEIPT_SERIALS })}
            </p>
          ) : null}
          {errors.serials ? (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
              <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
              {errors.serials}
            </p>
          ) : null}
          {problems.length > 0 ? (
            <div className="mt-1 rounded-md border border-danger bg-danger-subtle p-3">
              <p className="text-sm font-semibold text-danger-text">
                {t('receive.problems', { count: problems.length })}
              </p>
              <ul
                aria-label={t('receive.problemsLabel')}
                data-testid="serial-problems"
                className="mt-1 flex flex-col gap-1 text-sm text-danger-text"
              >
                {problems.map((problem) => (
                  <li key={problem.line} className="flex flex-wrap items-baseline gap-x-2">
                    <span>
                      {t('receive.line', { line: problem.line + 1, message: problemText(problem) })}
                    </span>
                    {problem.assetId ? (
                      <Link
                        href={routes.assetView(problem.assetId)}
                        className="underline underline-offset-2"
                      >
                        {t('receive.openAsset')}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-md font-semibold">{t('receive.shared')}</legend>
        <p className="text-sm text-muted">{t('receive.sharedHint')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('receive.purchaseDate')} error={errors.purchase_date || undefined}>
            {(control) => (
              <Input
                {...control}
                type="date"
                invalid={!!errors.purchase_date}
                value={shared.purchase_date}
                onChange={(event) => set('purchase_date', event.target.value)}
              />
            )}
          </Field>
          <Field label={t('receive.cost', { currency })} error={errors.cost || undefined}>
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                placeholder={moneyExample(currency, locale)}
                invalid={!!errors.cost}
                value={shared.cost}
                onChange={(event) => set('cost', event.target.value)}
              />
            )}
          </Field>
          <Field label={t('receive.supplier')} error={errors.vendor_id || undefined}>
            {(control) => (
              <Select
                {...control}
                invalid={!!errors.vendor_id}
                value={shared.vendor_id || NONE}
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
          <Field label={t('receive.orderNumber')} error={errors.order_number || undefined}>
            {(control) => (
              <Input
                {...control}
                invalid={!!errors.order_number}
                maxLength={200}
                value={shared.order_number}
                onChange={(event) => set('order_number', event.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('receive.location')}
            required={!!locationScope}
            hint={locationScope ? t('locationScope.requiredHint') : undefined}
            error={errors.location_id || undefined}
          >
            {(control) => (
              <LocationPicker
                {...control}
                invalid={!!errors.location_id}
                // no "none" for a location-scoped user: the API requires a location in scope
                clearable={!locationScope}
                value={shared.location_id}
                placeholder={locationScope ? undefined : t('common.none')}
                onChange={(id) => set('location_id', id)}
              />
            )}
          </Field>
          <Field
            label={t('receive.status')}
            required
            hint={t('receive.statusHint')}
            error={errors.status_id || undefined}
          >
            {(control) => (
              <Select
                {...control}
                invalid={!!errors.status_id}
                value={statusId}
                placeholder={t('common.choose')}
                onValueChange={(v) => set('status_id', v)}
                options={statuses.map((s) => ({ value: s.id, label: s.name }))}
              />
            )}
          </Field>
          <Field label={t('receive.department')} error={errors.department_id || undefined}>
            {(control) => (
              <DepartmentPicker
                {...control}
                invalid={!!errors.department_id}
                clearable
                value={shared.department_id}
                placeholder={t('receive.noDepartment')}
                onChange={(id) => set('department_id', id)}
              />
            )}
          </Field>
        </div>
        <Field label={t('receive.notes')} error={errors.notes || undefined}>
          {(control) => (
            <Textarea
              {...control}
              invalid={!!errors.notes}
              rows={3}
              maxLength={10000}
              value={shared.notes}
              onChange={(event) => set('notes', event.target.value)}
            />
          )}
        </Field>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          variant="primary"
          loading={saving}
          disabled={saving || blocked || !can('asset:create')}
        >
          <PackagePlus aria-hidden className="size-4" />
          {lines.length > 0
            ? t('receive.submit', { count: lines.length })
            : t('receive.submitEmpty')}
        </Button>
        <Button asChild>
          <Link href={modelId ? routes.stockModel(modelId) : routes.stock('model')}>
            {t('receive.cancel')}
          </Link>
        </Button>
      </div>
    </form>
  );
}

/** "50 assets created", with the labels of exactly these assets and the list of them (ED-42). */
function ReceiptDone({ receipt, onMore }: { receipt: AssetReceipt; onMore: () => void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const lookups = useLookups();
  const hasLabels = useHasLabels();
  const model = lookups.modelById.get(receipt.model_id);
  const first = receipt.assets[0]?.asset_tag ?? '';
  const last = receipt.assets[receipt.assets.length - 1]?.asset_tag ?? '';
  return (
    <section
      aria-labelledby="receipt-done"
      className="flex max-w-3xl flex-col gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <div role="status" aria-live="polite" className="flex items-start gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-6 shrink-0 text-success-text" />
        <div>
          <h2 id="receipt-done" className="text-lg font-semibold" data-testid="receipt-done">
            {t('receive.done.title', { count: receipt.count })}
          </h2>
          {model && first ? (
            <p className="text-base text-muted">
              {receipt.count === 1
                ? t('receive.done.descriptionOne', { model: model.name, first })
                : t('receive.done.description', { model: model.name, first, last })}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {hasLabels && can('asset:label') ? <PrintReceiptButton receipt={receipt} /> : null}
        <Button asChild>
          <Link href={routes.assetsFiltered({ receipt: receipt.id })}>
            <List aria-hidden className="size-4" />
            {t('receive.done.viewAssets')}
          </Link>
        </Button>
        <Button onClick={onMore}>
          <PackagePlus aria-hidden className="size-4" />
          {t('receive.done.receiveMore')}
        </Button>
        <Button asChild variant="link">
          <Link href={routes.stockModel(receipt.model_id)}>{t('receive.done.openModel')}</Link>
        </Button>
      </div>
    </section>
  );
}

/** The print-labels dialog for exactly the assets of this receipt (the batch filter `receipt_id`). */
function PrintReceiptButton({ receipt }: { receipt: AssetReceipt }) {
  const { t } = useI18n();
  const labels = useLabels();
  return (
    <Button
      variant="primary"
      onClick={() =>
        labels.open({ kind: 'filter', query: { receipt_id: receipt.id }, total: receipt.count })
      }
    >
      <Printer aria-hidden className="size-4" />
      {t('receive.done.printLabels')}
    </Button>
  );
}
