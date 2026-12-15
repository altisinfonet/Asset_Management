'use client';

import {
  addressFormat,
  euVatPrefix,
  normaliseTaxId,
  postalCodeRequired,
  taxIdTypesFor,
  type TaxIdType,
} from '@assettracker/schemas';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { FormError } from '@/components/auth/form-error';
import { CountrySelect } from '@/components/country-select';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { countryName } from '@/lib/country';
import { uiErrorText } from '@/lib/error-text';
import { planApi, type BillingDetails, type BillingDetailsUpdate } from '@/lib/plan/api';
import { GST_STATES, GSTIN_SHAPE, PHONE_SHAPE } from '@/lib/plan/billing';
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
  | 'region'
  | 'gstin'
  | 'tax_id_type'
  | 'tax_id'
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
  'region',
  'gstin',
  'tax_id_type',
  'tax_id',
  'email',
  'phone',
];
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The value of "No tax ID" (Radix Select has no empty value). */
const NO_TAX_ID = 'none';

function toForm(d: BillingDetails): FormState {
  const india = (d.country || 'IN') === 'IN';
  return {
    legal_name: d.legal_name ?? '',
    address_line1: d.address_line1 ?? '',
    address_line2: d.address_line2 ?? '',
    city: d.city ?? '',
    postal_code: d.postal_code ?? '',
    country: d.country || 'IN',
    state_code: d.state_code ?? '',
    region: india ? '' : (d.region ?? ''),
    gstin: d.gstin ?? '',
    // India's GSTIN has its own field; another kind is chosen here
    tax_id_type: !india && d.tax_id_type && d.tax_id_type !== 'in_gstin' ? d.tax_id_type : '',
    tax_id: !india && d.tax_id_type && d.tax_id_type !== 'in_gstin' ? (d.tax_id ?? '') : '',
    email: d.email ?? '',
    phone: d.phone ?? '',
  };
}

/**
 * Settings > Plan and billing -> Billing details (ED-85; any country since 0.8.0, ED-86): who pays. The legal name,
 * the address in the payer's country's shape (the state, province or region from the country's list where it has
 * one, the postal code with the country's word and format), an optional tax ID with its kind, the invoice email and
 * the payer's mobile number (Razorpay needs one to save a card for the renewals). **India is unchanged:** the GST
 * state (place of supply, required) and the GSTIN. The server's checks are shown on their fields.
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
  const format = addressFormat(form.country);
  const formRef = useRef<HTMLFormElement>(null);
  const here = countryName(form.country, locale);

  const set = (key: FieldKey, value: string) => setForm((f) => ({ ...f, [key]: value }));
  /** Another country: its region list and tax ID kinds differ, so the old ones go. */
  const setCountry = (country: string) => {
    if (!country || country === form.country) return;
    setForm((f) => ({ ...f, country, region: '', tax_id_type: '', tax_id: '' }));
    setErrors({});
  };

  const postalLabel = t(`orgIntl.billing.postal.${format.postalLabel}`);
  const regionLabel = t(`orgIntl.billing.region.${format.regionLabel}`);
  const taxType = form.tax_id_type as TaxIdType | '';
  const taxTypeLabel = taxType ? t(`orgIntl.billing.types.${taxType}`) : '';

  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = ORDER.find((k) => found[k]);
    if (first) {
      formRef.current
        ?.querySelector<HTMLElement>(
          `[name="${first}"], [data-field="${first}"] input, [data-field="${first}"] button`,
        )
        ?.focus();
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Partial<Record<FieldKey, string>> = {};
    for (const k of ['legal_name', 'address_line1', 'city'] as const) {
      if (!form[k].trim()) found[k] = t('plan.billing.required');
    }
    const gstin = form.gstin.trim().toUpperCase();
    let taxId: string | null = null;
    if (india) {
      // India: exactly as before (ED-85)
      if (!form.state_code) found.state_code = t('plan.billing.stateRequired');
      if (gstin) {
        if (!GSTIN_SHAPE.test(gstin)) found.gstin = t('plan.billing.gstinInvalid');
        else if (form.state_code && gstin.slice(0, 2) !== form.state_code)
          found.gstin = t('plan.billing.gstinState');
      }
    } else {
      const postal = form.postal_code.trim();
      if (postalCodeRequired(form.country) && !postal) {
        found.postal_code = t('orgIntl.billing.postalRequired', { label: postalLabel });
      } else if (postal && format.postalPattern && !format.postalPattern.test(postal)) {
        found.postal_code = t('orgIntl.billing.postalInvalid', {
          label: postalLabel,
          country: here,
          example: format.postalExample ?? '',
        });
      }
      if (format.regions && !form.region) {
        found.region = t('orgIntl.billing.regionRequired', { label: regionLabel.toLowerCase() });
      }
      if (taxType) {
        if (!form.tax_id.trim()) found.tax_id = t('orgIntl.billing.taxIdRequired');
        else {
          const checked = normaliseTaxId(taxType, form.tax_id, form.country);
          if ('problem' in checked) {
            found.tax_id = t('orgIntl.billing.taxIdInvalid', { type: taxTypeLabel });
          } else taxId = checked.value;
        }
      }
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
      // [ORG-INTL] outside India: the region and a tax ID with its kind
      region: india ? null : orNull(form.region),
      tax_id_type: !india && taxType && taxId ? taxType : null,
      tax_id: !india && taxType && taxId ? taxId : null,
      email: orNull(email),
      phone: phone || null,
    };
    setBusy(true);
    try {
      const saved = await planApi.setBillingDetails(body);
      client.setQueryData(BILLING_KEY, saved);
      // ED-86 with ED-88: the payer's country decides the plan's currency and the providers offered ("Pay with")
      if (saved.country !== details.country) {
        await client.invalidateQueries({ queryKey: PLAN_KEY, exact: true });
      }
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

  const stateOptions = Object.entries(GST_STATES).map(([code, name]) => ({
    value: code,
    label: `${name} (${code})`,
  }));
  const regionOptions = format.regions
    ? Object.entries(format.regions)
        .map(([code, name]) => ({ value: code, label: name }))
        .sort((a, b) => a.label.localeCompare(b.label, locale))
    : [];
  const taxOptions = [
    { value: NO_TAX_ID, label: t('orgIntl.billing.taxIdTypeNone') },
    ...taxIdTypesFor(form.country)
      .filter((k) => k !== 'in_gstin')
      .map((k) => ({ value: k, label: t(`orgIntl.billing.types.${k}`) })),
  ];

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
      placeholder?: string;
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
          placeholder={options.placeholder}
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
        <Field
          label={t('orgIntl.billing.payingCountry')}
          required
          hint={t('orgIntl.billing.payingCountryHint')}
          error={errors.country}
        >
          {(control) => (
            <CountrySelect
              id={control.id}
              aria-describedby={control['aria-describedby']}
              aria-required={control['aria-required']}
              value={form.country}
              onChange={setCountry}
              data-testid="billing-country"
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
        ) : format.regions ? (
          <Field label={regionLabel} required error={errors.region}>
            {(control) => (
              <Select
                {...control}
                name="region"
                value={form.region || undefined}
                placeholder={t('orgIntl.billing.regionPlaceholder')}
                onValueChange={(v) => set('region', v)}
                options={regionOptions}
              />
            )}
          </Field>
        ) : (
          text('region', regionLabel, {
            hint: t('orgIntl.billing.regionHint'),
            autoComplete: 'address-level1',
            maxLength: 100,
          })
        )}
        {text('address_line1', t('plan.billing.address1'), {
          required: true,
          autoComplete: 'address-line1',
          maxLength: 200,
        })}
        {text('address_line2', t('plan.billing.address2'), {
          autoComplete: 'address-line2',
          maxLength: 200,
        })}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:col-span-2">
          {text('city', t('plan.billing.city'), {
            required: true,
            autoComplete: 'address-level2',
            maxLength: 100,
          })}
          {text('postal_code', postalLabel, {
            required: !india && postalCodeRequired(form.country),
            autoComplete: 'postal-code',
            maxLength: 20,
            ...(format.postalExample
              ? {
                  hint: t('orgIntl.billing.postalExample', { example: format.postalExample }),
                }
              : {}),
          })}
        </div>
        {india ? (
          text('gstin', t('plan.billing.gstin'), {
            hint: t('plan.billing.gstinHint'),
            className: 'font-tag uppercase',
            upper: true,
            maxLength: 15,
          })
        ) : (
          <>
            <Field
              label={t('orgIntl.billing.taxIdType')}
              hint={t('orgIntl.billing.taxIdHint')}
              error={errors.tax_id_type}
            >
              {(control) => (
                <Select
                  {...control}
                  name="tax_id_type"
                  value={form.tax_id_type || NO_TAX_ID}
                  onValueChange={(v) => {
                    set('tax_id_type', v === NO_TAX_ID ? '' : v);
                    if (v === NO_TAX_ID) set('tax_id', '');
                  }}
                  options={taxOptions}
                />
              )}
            </Field>
            {taxType
              ? text('tax_id', t('orgIntl.billing.taxId'), {
                  required: true,
                  hint: t(`orgIntl.billing.typeHints.${taxType}`, {
                    prefix: euVatPrefix(form.country),
                  }),
                  className: taxType === 'other' ? undefined : 'font-tag',
                  maxLength: 60,
                })
              : null}
          </>
        )}
        {text('phone', t('plan.billing.phone'), {
          hint: t(india ? 'plan.billing.phoneHintIndia' : 'plan.billing.phoneHint'),
          type: 'tel',
          inputMode: 'tel',
          autoComplete: 'tel',
          maxLength: 20,
        })}
      </div>
      {india ? null : (
        <p className="text-sm text-muted" data-testid="billing-export-note">
          {t('orgIntl.billing.exportNote')}
        </p>
      )}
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
