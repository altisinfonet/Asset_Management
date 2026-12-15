'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { formatByteUnit } from '@/lib/bytes';
import { storageSize, uiErrorText } from '@/lib/error-text';
import { numberInputValue, parseDecimal } from '@/lib/number-input';
import {
  operatorApi,
  toOperatorError,
  type OperatorOrganisation,
  type OperatorPlanDetail,
  type OperatorPlanUpdate,
} from '@/lib/operator/api';

type PlanKey = OperatorPlanUpdate['plan_key'];
type Payment = OperatorPlanUpdate['payment'];
const PLAN_KEYS: PlanKey[] = ['free', 'starter', 'pro', 'enterprise'];
const PAYMENTS: Payment[] = ['card', 'invoiced', 'none'];
type SubscriptionStatus = NonNullable<OperatorPlanDetail['subscription']>['status'];
/** The statuses this console has words for; a newer one is shown as it is. */
const STATUS_KEYS: readonly SubscriptionStatus[] = [
  'incomplete',
  'active',
  'pending_approval',
  'past_due',
  'grace',
  'cancelled',
  'lapsed',
  'replaced',
  'abandoned',
];

interface FormState {
  plan_key: PlanKey;
  payment: Payment;
  asset_limit: string;
  user_limit: string;
  saml: boolean;
  contract_start: string;
  contract_end: string;
  grace_days: string;
  note: string;
  /** ED-81: the storage override in GB and the longest audit retention in months (blank: the plan's). */
  storage_gb: string;
  audit_months: string;
}

type FieldKey =
  | 'asset_limit'
  | 'user_limit'
  | 'grace_days'
  | 'contract_start'
  | 'contract_end'
  | 'note'
  | 'addons'
  | 'payment'
  | 'plan_key'
  | 'storage_limit_bytes'
  | 'audit_retention_months';

const GB = 1024 ** 3;
/** ED-81: each plan's own storage (GB) and longest audit retention (months), for the hints. */
const PLAN_STORAGE_GB: Record<PlanKey, number> = { free: 1, starter: 10, pro: 50, enterprise: 250 };
const PLAN_RETENTION: Record<PlanKey, number> = { free: 1, starter: 12, pro: 36, enterprise: 36 };

function toForm(detail: OperatorPlanDetail, locale: string): FormState {
  return {
    plan_key: detail.plan_key,
    payment: detail.payment,
    asset_limit: detail.asset_limit === null ? '' : String(detail.asset_limit),
    user_limit: detail.user_limit === null ? '' : String(detail.user_limit),
    saml: detail.addons.includes('saml'),
    contract_start: detail.contract_start ?? '',
    contract_end: detail.contract_end ?? '',
    grace_days: detail.grace_days === null ? '' : String(detail.grace_days),
    note: detail.note ?? '',
    storage_gb:
      detail.storage_limit_bytes === null ? '' : gigabytesText(detail.storage_limit_bytes, locale),
    audit_months:
      detail.audit_retention_months === null ? '' : String(detail.audit_retention_months),
  };
}

/** The largest storage override the operator can type, in GB. */
const MAX_STORAGE_GB = 102_400;

/** Bytes as the editable GB of the field, in the operator's regional format ("0.5", "0,5" in de-DE). */
function gigabytesText(bytes: number, locale: string): string {
  const gb = Math.round((bytes / GB) * 100) / 100;
  return numberInputValue(gb, locale, Number.isInteger(gb) ? 0 : 2);
}

/**
 * ED-81: GB typed by the operator ("250", "0.5"; "0,5" in de-DE: the regional format, 0.8.2) as bytes; blank is
 * null, anything else undefined.
 */
function gigabytes(value: string, locale: string): number | null | undefined {
  const gb = parseDecimal(value, locale, 2);
  if (gb === null) return null;
  if (gb === 'invalid') return undefined;
  return gb <= MAX_STORAGE_GB ? Math.round(gb * GB) : undefined;
}

/** A blank field is null; otherwise a whole number, or undefined when it is not one. */
function wholeNumber(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

/**
 * The organisation's subscription (ED-79, ED-85), read-only: the provider it is paid through, its status, the
 * period, the next renewal and the saved payment method. The console never changes it (a refund is made on the
 * provider's dashboard).
 */
function SubscriptionFacts({ sub }: { sub: NonNullable<OperatorPlanDetail['subscription']> }) {
  const { t, formatDate, formatDateTime } = useI18n();
  const none = t('operatorPlan.subscription.none');
  const kind = t(`operatorPayments.kinds.${sub.provider}`);
  const status = STATUS_KEYS.includes(sub.status)
    ? t(`operatorPlan.subscription.statuses.${sub.status}`)
    : sub.status;
  const rows: Array<[string, string]> = [
    [
      t('operatorPlan.subscription.provider'),
      t('operatorPlan.subscription.paidThrough', {
        label: sub.provider_label || kind,
        provider: kind,
      }),
    ],
    [t('operatorPlan.subscription.id'), sub.subscription_id],
    [t('operatorPlan.subscription.status'), status],
    [
      t('operatorPlan.subscription.plan'),
      `${t(`operatorPlan.plans.${sub.plan}`)}, ${t(`operatorPlan.subscription.interval.${sub.interval}`)}`,
    ],
    [
      t('operatorPlan.subscription.periodEnd'),
      sub.current_period_end ? formatDate(sub.current_period_end) : none,
    ],
    [
      t('operatorPlan.subscription.nextCharge'),
      sub.next_charge_at ? formatDateTime(sub.next_charge_at) : none,
    ],
    [
      t('operatorPlan.subscription.paymentMethod'),
      sub.payment_method ?? t('operatorPlan.subscription.noPaymentMethod'),
    ],
    [
      t('operatorPlan.subscription.cancelAtPeriodEnd'),
      sub.cancel_at_period_end
        ? t('operatorPlan.subscription.yes')
        : t('operatorPlan.subscription.no'),
    ],
    [
      t('operatorPlan.subscription.paymentFailedAt'),
      sub.payment_failed_at ? formatDateTime(sub.payment_failed_at) : none,
    ],
    ...(sub.grace_ends_at
      ? ([[t('operatorPlan.subscription.graceEndsAt'), formatDateTime(sub.grace_ends_at)]] as Array<
          [string, string]
        >)
      : []),
    [
      t('operatorPlan.subscription.verifiedAt'),
      sub.verified_at ? formatDateTime(sub.verified_at) : none,
    ],
  ];
  return (
    <section
      aria-labelledby="operator-plan-subscription"
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      data-testid="operator-plan-subscription"
    >
      <h3 id="operator-plan-subscription" className="text-base font-semibold text-text">
        {t('operatorPlan.subscription.title')}
      </h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="break-all text-text">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">{t('operatorPlan.subscription.hint')}</p>
    </section>
  );
}

/**
 * The Plan action of the operator console (M6-BILL-05, plan decision 31, ED-77): set an organisation's
 * plan by hand, how it is paid, limit overrides, the SAML add-on (Pro), the contract dates with the
 * grace after them, and a note (invoice or PO number). Shows what is in force after saving. Audited by
 * the API (`operator.organisation.plan_set`).
 */
export function PlanDialog({
  organisation,
  onClose,
  onSaved,
  onSessionEnded,
}: {
  organisation: OperatorOrganisation | null;
  onClose: () => void;
  onSaved: (detail: OperatorPlanDetail) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t, formatNumber, locale } = useI18n();
  const [detail, setDetail] = useState<OperatorPlanDetail | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(organisation);
  if (organisation && organisation !== shown) {
    // another organisation: start from an empty form while its plan loads
    setShown(organisation);
    setDetail(null);
    setForm(null);
    setLoadError(null);
    setErrors({});
    setFormError(null);
  }
  const id = organisation?.id;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    operatorApi
      .plan(id, controller.signal)
      .then((d) => {
        setDetail(d);
        setForm(toForm(d, locale));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const ui = toOperatorError(err);
        if (!onSessionEnded(ui)) setLoadError(ui);
      });
    return () => controller.abort();
  }, [id, onSessionEnded, locale]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!id || !form) return;
    const found: Partial<Record<FieldKey, string>> = {};
    const assetLimit = wholeNumber(form.asset_limit);
    const userLimit = wholeNumber(form.user_limit);
    const grace = wholeNumber(form.grace_days);
    if (assetLimit === undefined) found.asset_limit = t('operatorPlan.numberInvalid');
    if (userLimit === undefined) found.user_limit = t('operatorPlan.numberInvalid');
    if (grace === undefined) found.grace_days = t('operatorPlan.numberInvalid');
    const storage = gigabytes(form.storage_gb, locale);
    const auditMonths = wholeNumber(form.audit_months);
    if (storage === undefined)
      found.storage_limit_bytes = t('operatorPlan.gbInvalid', {
        max: formatNumber(MAX_STORAGE_GB),
      });
    if (
      auditMonths === undefined ||
      (auditMonths !== null && (auditMonths < 1 || auditMonths > 120))
    )
      found.audit_retention_months = t('operatorPlan.monthsInvalid');
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    const body: OperatorPlanUpdate = {
      plan_key: form.plan_key,
      payment: form.payment,
      asset_limit: assetLimit ?? null,
      user_limit: userLimit ?? null,
      addons: form.saml && form.plan_key === 'pro' ? ['saml'] : [],
      contract_start: form.contract_start || null,
      contract_end: form.contract_end || null,
      grace_days: grace ?? null,
      note: form.note.trim() || null,
      storage_limit_bytes: storage ?? null,
      audit_retention_months: auditMonths ?? null,
    };
    setBusy(true);
    try {
      const saved = await operatorApi.setPlan(id, body);
      setDetail(saved);
      setForm(toForm(saved, locale));
      onSaved(saved);
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      const byField: Partial<Record<FieldKey, string>> = {};
      for (const fe of ui.fieldErrors) {
        const key = fe.pointer.replace(/^\//, '').split('/')[0] as FieldKey;
        byField[key] ??= fe.message;
      }
      setErrors(byField);
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  const name = shown?.name ?? '';
  const effective = detail?.effective;
  const effectiveText = effective
    ? t('operatorPlan.effective', {
        plan: effective.plan.name,
        limit:
          effective.limits.assets === null
            ? t('operatorPlan.effectiveUnlimited')
            : t('operatorPlan.effectiveLimit', { count: formatNumber(effective.limits.assets) }),
      })
    : '';

  return (
    <Dialog open={organisation !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('operatorPlan.title', { name })}</DialogTitle>
          <DialogDescription>{t('operatorPlan.description')}</DialogDescription>
        </DialogHeader>
        {loadError ? (
          <FormError message={t('operatorPlan.loadFailed')} requestId={loadError.requestId} />
        ) : !form ? (
          <div role="status" className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <span className="sr-only">{t('common.loading')}</span>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
            {effective ? (
              <Banner tone={effective.lapsed ? 'warning' : 'info'}>
                <span data-testid="plan-effective">{effectiveText}</span>
                {effective.lapsed ? (
                  <span className="block">{t('operatorPlan.effectiveLapsed')}</span>
                ) : null}
                {detail?.usage ? (
                  <span className="block" data-testid="plan-usage">
                    {effective.storage_bytes === null
                      ? t('operatorPlan.usageUnlimited', {
                          used: storageSize(detail.usage.storage_bytes, locale),
                          months: t('plan.months', { count: effective.audit_retention_months }),
                        })
                      : t('operatorPlan.usage', {
                          used: storageSize(detail.usage.storage_bytes, locale),
                          limit: storageSize(effective.storage_bytes, locale),
                          months: t('plan.months', { count: effective.audit_retention_months }),
                        })}
                    {detail.usage.audit_retention_pending ? (
                      <span className="block">
                        {t('operatorPlan.usagePending', {
                          months: t('plan.months', {
                            count: detail.usage.audit_retention_pending.months,
                          }),
                          date: detail.usage.audit_retention_pending.purge_from,
                        })}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </Banner>
            ) : null}
            {detail?.subscription ? <SubscriptionFacts sub={detail.subscription} /> : null}
            {detail?.signup_email ? (
              <p className="text-sm text-muted">
                {t('operatorPlan.signupEmail', { email: detail.signup_email })}
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('operatorPlan.plan')} required error={errors.plan_key}>
                {(control) => (
                  <Select
                    {...control}
                    name="plan_key"
                    value={form.plan_key}
                    onValueChange={(v) => set('plan_key', v as PlanKey)}
                    options={PLAN_KEYS.map((k) => ({
                      value: k,
                      label: t(`operatorPlan.plans.${k}`),
                    }))}
                  />
                )}
              </Field>
              <Field label={t('operatorPlan.payment')} required error={errors.payment}>
                {(control) => (
                  <Select
                    {...control}
                    name="payment"
                    value={form.payment}
                    onValueChange={(v) => set('payment', v as Payment)}
                    options={PAYMENTS.map((p) => ({
                      value: p,
                      label: t(`operatorPlan.payments.${p}`),
                    }))}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.assetLimit')}
                hint={t('operatorPlan.assetLimitHint')}
                error={errors.asset_limit}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="asset_limit"
                    inputMode="numeric"
                    value={form.asset_limit}
                    onChange={(e) => set('asset_limit', e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.userLimit')}
                hint={t('operatorPlan.userLimitHint')}
                error={errors.user_limit}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="user_limit"
                    inputMode="numeric"
                    value={form.user_limit}
                    onChange={(e) => set('user_limit', e.target.value)}
                  />
                )}
              </Field>
              <Field label={t('operatorPlan.contractStart')} error={errors.contract_start}>
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    name="contract_start"
                    value={form.contract_start}
                    onChange={(e) => set('contract_start', e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.contractEnd')}
                hint={t('operatorPlan.contractHint')}
                error={errors.contract_end}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    name="contract_end"
                    value={form.contract_end}
                    onChange={(e) => set('contract_end', e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.graceDays')}
                hint={t('operatorPlan.graceHint')}
                error={errors.grace_days}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="grace_days"
                    inputMode="numeric"
                    value={form.grace_days}
                    onChange={(e) => set('grace_days', e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.storageLimit')}
                hint={t('operatorPlan.storageLimitHint', {
                  size: formatByteUnit(PLAN_STORAGE_GB[form.plan_key], 'gigabyte', locale),
                })}
                error={errors.storage_limit_bytes}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="storage_gb"
                    inputMode="decimal"
                    value={form.storage_gb}
                    onChange={(e) => set('storage_gb', e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t('operatorPlan.retentionMonths')}
                hint={t('operatorPlan.retentionMonthsHint', {
                  months: t('plan.months', { count: PLAN_RETENTION[form.plan_key] }),
                })}
                error={errors.audit_retention_months}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="audit_months"
                    inputMode="numeric"
                    value={form.audit_months}
                    onChange={(e) => set('audit_months', e.target.value)}
                  />
                )}
              </Field>
              <div className="flex flex-col justify-center gap-1">
                <Checkbox
                  label={t('operatorPlan.saml')}
                  checked={form.saml && form.plan_key === 'pro'}
                  disabled={form.plan_key !== 'pro'}
                  onCheckedChange={(v) => set('saml', v === true)}
                />
                <span className="text-sm text-muted">{t('operatorPlan.samlHint')}</span>
                {errors.addons ? (
                  <span className="text-sm text-danger-text">{errors.addons}</span>
                ) : null}
              </div>
            </div>
            <Field
              label={t('operatorPlan.note')}
              hint={t('operatorPlan.noteHint')}
              error={errors.note}
            >
              {(control) => (
                <Textarea
                  {...control}
                  name="note"
                  maxLength={500}
                  value={form.note}
                  onChange={(e) => set('note', e.target.value)}
                />
              )}
            </Field>
            <FormError
              message={formError ? uiErrorText(t, formError) : null}
              requestId={formError?.requestId}
            />
            <DialogFooter>
              <Button onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" loading={busy}>
                {t('operatorPlan.save')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
