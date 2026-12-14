'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { planApi, type BillingDetails, type BillingDetailsUpdate } from '@/lib/plan/api';
import {
  BILLING_COUNTRIES,
  countryName,
  GST_STATES,
  GSTIN_SHAPE,
  PHONE_SHAPE,
} from '@/lib/plan/billing';
import { PLAN_KEY } from '@/lib/plan/queries';

export const BILLING_KEY = [...PLAN_KEY, 'billing-details'] as const;

type FieldKey =
  | 'legal_name'
  | 'address_line1'
  | 'address_line2'
  | 'city'
  | 'postal_code'
  | 'country'
  | 'state_code'
  | 'gstin'
  | 'email'
  | 'phone';
type FormState = Record<FieldKey, string>;
const ORDER: FieldKey[] = [
  'legal_name',
  'address_line1',
  'address_line2',
  'city',
  'postal_code',
  'country',
  'state_code',
  'gstin',
  'email',
  'phone',
];
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toForm(d: BillingDetails): FormState {
  return {
    legal_name: d.legal_name ?? '',
    address_line1: d.address_line1 ?? '',
    address_line2: d.address_line2 ?? '',
    city: d.city ?? '',
    postal_code: d.postal_code ?? '',
    country: d.country || 'IN',
    state_code: d.state_code ?? '',
    gstin: d.gstin ?? '',
    email: d.email ?? '',
    phone: d.phone ?? '',
  };
}

/**
 * Settings > Plan and billing -> Billing details (ED-85): the legal name, address, place of supply (the GST state,
 * required in India) and optional GSTIN printed on our GST tax invoices, the invoice email and the payer's mobile
 * number (Razorpay needs one to save a card for the renewals). The server's checks are shown on their fields.
 */
export function BillingDetailsCard() {
  const { t } = useI18n();
  const details = useQuery({
    queryKey: BILLING_KEY,
    queryFn: ({ signal }) => planApi.billingDetails(signal),
    retry: false,
  });
  return (
    <section
      aria-labelledby="plan-billing"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
      data-testid="plan-billing"
    >
      <div className="flex flex-col gap-1">
        <h3 id="plan-billing" className="text-base font-semibold text-text">
          {t('plan.billing.title')}
        </h3>
        <p className="text-sm text-muted">{t('plan.billing.description')}</p>
      </div>
      {details.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : details.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void details.refetch()}>{t('common.retry')}</Button>}
        >
          {t('plan.billing.loadFailed')}
        </Banner>
      ) : (
        <BillingForm key={details.data.updated_at ?? 'new'} details={details.data} />
      )}
    </section>
  );
}

function BillingForm({ details }: { details: BillingDetails }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [form, setForm] = useState<FormState>(() => toForm(details));
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const india = form.country === 'IN';
  const formRef = useRef<HTMLFormElement>(null);

  const set = (key: FieldKey, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = ORDER.find((k) => found[k]);
    if (first) formRef.current?.querySelector<HTMLElement>(`input[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Partial<Record<FieldKey, string>> = {};
    for (const k of ['legal_name', 'address_line1', 'city'] as const) {
      if (!form[k].trim()) found[k] = t('plan.billing.required');
    }
    if (india && !form.state_code) found.state_code = t('plan.billing.stateRequired');
    const gstin = form.gstin.trim().toUpperCase();
    if (gstin) {
      if (!GSTIN_SHAPE.test(gstin)) found.gstin = t('plan.billing.gstinInvalid');
      else if (india && form.state_code && gstin.slice(0, 2) !== form.state_code)
        found.gstin = t('plan.billing.gstinState');
    }
    const email = form.email.trim();
    if (email && !EMAIL_SHAPE.test(email)) found.email = t('plan.billing.emailInvalid');
    const phone = form.phone.replace(/[\s-]/g, '');
    if (phone && !PHONE_SHAPE.test(phone)) found.phone = t('plan.billing.phoneInvalid');
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) {
      focusFirst(found);
      return;
    }
    const orNull = (v: string) => (v.trim() ? v.trim() : null);
    const body: BillingDetailsUpdate = {
      legal_name: form.legal_name.trim(),
      address_line1: form.address_line1.trim(),
      address_line2: orNull(form.address_line2),
      city: form.city.trim(),
      postal_code: orNull(form.postal_code),
      country: form.country,
      state_code: india ? orNull(form.state_code) : null,
      gstin: india && gstin ? gstin : null,
      email: orNull(email),
      phone: phone || null,
    };
    setBusy(true);
    try {
      const saved = await planApi.setBillingDetails(body);
      client.setQueryData(BILLING_KEY, saved);
      toast({ variant: 'success', title: t('plan.billing.saved') });
    } catch (err) {
      const ui = getApi().toUiError(err);
      const byField: Partial<Record<FieldKey, string>> = {};
      const rest: typeof ui.fieldErrors = [];
      for (const fe of ui.fieldErrors) {
        const key = fe.pointer.replace(/^\//, '').split('/')[0] as FieldKey;
        if (ORDER.includes(key)) byField[key] ??= fe.message;
        else rest.push(fe);
      }
      setErrors(byField);
      focusFirst(byField);
      if (Object.keys(byField).length === 0 || rest.length > 0) setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  const countries = [...new Set([...BILLING_COUNTRIES, form.country])];
  const countryOptions = [
    { value: 'IN', label: countryName('IN', locale) },
    ...countries
      .filter((c) => c !== 'IN')
      .map((c) => ({ value: c, label: countryName(c, locale) }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
  ];
  const stateOptions = Object.entries(GST_STATES).map(([code, name]) => ({
    value: code,
    label: `${name} (${code})`,
  }));

  const text = (
    key: FieldKey,
    label: string,
    options: {
      required?: boolean;
      hint?: string;
      autoComplete?: string;
      type?: string;
      inputMode?: 'tel' | 'email' | 'text';
      className?: string;
      upper?: boolean;
      maxLength?: number;
    } = {},
  ) => (
    <Field label={label} required={options.required} hint={options.hint} error={errors[key]}>
      {(control) => (
        <Input
          {...control}
          name={key}
          type={options.type ?? 'text'}
          inputMode={options.inputMode}
          autoComplete={options.autoComplete ?? 'off'}
          maxLength={options.maxLength}
          className={options.className}
          value={form[key]}
          onChange={(e) => set(key, options.upper ? e.target.value.toUpperCase() : e.target.value)}
        />
      )}
    </Field>
  );

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {text('legal_name', t('plan.billing.legalName'), {
          required: true,
          autoComplete: 'organization',
          maxLength: 200,
        })}
        {text('email', t('plan.billing.email'), {
          hint: t('plan.billing.emailHint'),
          type: 'email',
          inputMode: 'email',
          autoComplete: 'email',
          maxLength: 320,
        })}
        {text('address_line1', t('plan.billing.address1'), {
          required: true,
          autoComplete: 'address-line1',
          maxLength: 200,
        })}
        {text('address_line2', t('plan.billing.address2'), {
          autoComplete: 'address-line2',
          maxLength: 200,
        })}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {text('city', t('plan.billing.city'), {
            required: true,
            autoComplete: 'address-level2',
            maxLength: 100,
          })}
          {text('postal_code', t('plan.billing.postalCode'), {
            autoComplete: 'postal-code',
            maxLength: 20,
          })}
        </div>
        <Field label={t('plan.billing.country')} required error={errors.country}>
          {(control) => (
            <Select
              {...control}
              name="country"
              value={form.country}
              onValueChange={(v) => set('country', v)}
              options={countryOptions}
            />
          )}
        </Field>
        {india ? (
          <Field
            label={t('plan.billing.state')}
            hint={t('plan.billing.stateHint')}
            required
            error={errors.state_code}
          >
            {(control) => (
              <Select
                {...control}
                name="state_code"
                value={form.state_code || undefined}
                placeholder={t('plan.billing.statePlaceholder')}
                onValueChange={(v) => set('state_code', v)}
                options={stateOptions}
              />
            )}
          </Field>
        ) : null}
        {india
          ? text('gstin', t('plan.billing.gstin'), {
              hint: t('plan.billing.gstinHint'),
              className: 'font-tag uppercase',
              upper: true,
              maxLength: 15,
            })
          : null}
        {text('phone', t('plan.billing.phone'), {
          hint: t('plan.billing.phoneHint'),
          type: 'tel',
          inputMode: 'tel',
          autoComplete: 'tel',
          maxLength: 20,
        })}
      </div>
      <FormError
        message={formError ? `${t('plan.billing.saveFailed')} ${uiErrorText(t, formError)}` : null}
        requestId={formError?.requestId}
      />
      <div>
        <Button type="submit" variant="primary" loading={busy}>
          {t('plan.billing.save')}
        </Button>
      </div>
    </form>
  );
}
