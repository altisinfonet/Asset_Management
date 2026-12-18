'use client';

import { Check, Copy } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Badge } from '@/components/ui/badge';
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
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n, type TranslationKey, type Translator } from '@/i18n';
import type { UiError } from '@/lib/api';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import { toOperatorError } from '@/lib/operator/api';
import {
  accountsOfKind,
  paymentProvidersApi,
  providerInUseOf,
  type PaymentMethodRestriction,
  type PaymentProvider,
  type PaymentProviderKind,
  type PaymentProviderKindInfo,
  type ProviderInUse,
} from '@/lib/operator/payment-providers';

const KIND_ORDER: PaymentProviderKind[] = [
  'razorpay',
  'fake',
  'stripe',
  'cashfree',
  'payu',
  'paddle',
];
/** ED-89: Paddle's client-side token (public; `test_` = sandbox, `live_` = production). */
const PADDLE_TOKEN = /^(test|live)_[A-Za-z0-9]{10,64}$/;
/** ED-89: the tax categories of the products Paddle sells (the API's `settings.tax_category`). */
const PADDLE_TAX_CATEGORIES = [
  'saas',
  'standard',
  'digital-goods',
  'software-programming-services',
] as const;
export type PaddleTaxCategory = (typeof PADDLE_TAX_CATEGORIES)[number];
/** ED-89: "Currencies accepted" of a new Paddle account (never INR: a customer in India pays our GST invoice). */
const PADDLE_DEFAULT_CURRENCIES = ['USD', 'EUR', 'GBP'];
/** ED-99: Stripe's publishable key (public; `pk_test_` = test mode, `pk_live_` = live mode). */
const STRIPE_KEY = /^pk_(test|live)_[A-Za-z0-9]{8,200}$/;
/** The currencies a new provider of this kind starts with (ED-99: Stripe, like Paddle, never INR). */
const defaultCurrencies = (kind: PaymentProviderKind) =>
  kind === 'paddle' || kind === 'stripe' ? [...PADDLE_DEFAULT_CURRENCIES] : ['INR'];
const RAZORPAY_KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]+$/;
/** PayU's merchant key (ED-85 phase 2): a few letters and digits, as the PayU dashboard shows it. */
const PAYU_KEY = /^[A-Za-z0-9]{4,20}$/;
/** A Cashfree app id (letters and digits; a sandbox one starts with TEST). */
const CASHFREE_APP_ID = /^[A-Za-z0-9]{8,64}$/;
const CODE = /^\d{6}$/;
const ANY = '__any';

/** A secret field's name in words (`key_secret` -> "Key secret"); an unknown one as it is. */
export function secretLabel(t: Translator['t'], name: string): string {
  const key = `operatorPayments.secretNames.${name}` as TranslationKey;
  const label = t(key);
  return label === key ? name.replace(/_/g, ' ') : label;
}

/** The operator's authenticator code, asked again for keys. */
function CodeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const { t } = useI18n();
  return (
    <Field
      label={t('operatorPayments.code.label')}
      hint={t('operatorPayments.code.hint')}
      required
      error={error}
    >
      {(control) => (
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="w-40 font-tag tracking-widest"
          autoFocus
          value={value}
          // a pasted "123 456" keeps only its digits
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          {...control}
        />
      )}
    </Field>
  );
}

function MethodSelect({
  value,
  onChange,
}: {
  value: PaymentMethodRestriction;
  onChange: (value: PaymentMethodRestriction) => void;
}) {
  const { t } = useI18n();
  return (
    <Field
      label={t('operatorPayments.addDialog.method')}
      hint={t('operatorPayments.addDialog.methodHint')}
      hideOptional
    >
      {(control) => (
        <Select
          {...control}
          name="method"
          value={value ?? ANY}
          onValueChange={(v) => onChange(v === ANY ? null : (v as 'card' | 'upi'))}
          options={[
            { value: ANY, label: t('operatorPayments.methods.any') },
            { value: 'card', label: t('operatorPayments.methods.card') },
            { value: 'upi', label: t('operatorPayments.methods.upi') },
          ]}
        />
      )}
    </Field>
  );
}

/** The currencies offered as boxes in "Currencies accepted" (others are typed). */
const COMMON_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'];
const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * "Currencies accepted" (0.8.2): the currencies a new checkout may go through this provider in (INR by default). A
 * kind that takes INR only (Cashfree, PayU: `supported` from the API's kinds) shows INR alone, fixed; Razorpay says
 * that other currencies need International payments on its account and are paid by card.
 */
function CurrenciesField({
  kind,
  supported,
  value,
  onChange,
  error,
}: {
  kind: PaymentProviderKind;
  /** The kind's own list (`kinds[].currencies`); null: any. */
  supported: readonly string[] | null | undefined;
  value: string[];
  onChange: (value: string[]) => void;
  error?: string | undefined;
}) {
  const { t } = useI18n();
  const [other, setOther] = useState('');
  const [otherError, setOtherError] = useState<string | undefined>();
  // a kind with ONE currency (Cashfree, PayU: INR) shows it fixed; a kind with a list (Paddle) offers its own
  const fixed = supported && supported.length === 1 ? supported : null;
  const allowed = supported && supported.length > 1 ? supported : null;
  const options = fixed ?? [
    ...new Set([...COMMON_CURRENCIES.filter((c) => !allowed || allowed.includes(c)), ...value]),
  ];
  const hint = fixed
    ? t('operatorPayments.currencies.inrOnly', { provider: t(`operatorPayments.kinds.${kind}`) })
    : kind === 'razorpay'
      ? t('operatorPayments.currencies.hintRazorpay')
      : kind === 'paddle'
        ? t('operatorPayments.currencies.hintPaddle')
        : kind === 'stripe'
          ? t('operatorPayments.currencies.hintStripe')
          : t('operatorPayments.currencies.hint');
  const toggle = (code: string, on: boolean) =>
    onChange(on ? [...value, code] : value.filter((c) => c !== code));
  const addOther = () => {
    const code = other.trim().toUpperCase();
    if (!CURRENCY_CODE.test(code)) {
      setOtherError(t('operatorPayments.currencies.otherInvalid'));
      return;
    }
    if (allowed && !allowed.includes(code)) {
      setOtherError(
        t('operatorPayments.currencies.notTaken', {
          provider: t(`operatorPayments.kinds.${kind}`),
          currency: code,
        }),
      );
      return;
    }
    setOtherError(undefined);
    setOther('');
    if (!value.includes(code)) onChange([...value, code]);
  };
  return (
    <fieldset className="flex flex-col gap-2" data-testid="provider-currencies-field">
      <legend className="text-sm font-medium text-text">
        {t('operatorPayments.currencies.label')}
      </legend>
      <div className="flex flex-wrap gap-3">
        {options.map((code) => (
          <label key={code} className="flex items-center gap-2 text-base text-text">
            <input
              type="checkbox"
              className="size-4 accent-(--color-primary)"
              checked={fixed ? fixed.includes(code) : value.includes(code)}
              disabled={fixed !== null}
              onChange={(e) => toggle(code, e.target.checked)}
            />
            <span className="font-tag">{code}</span>
          </label>
        ))}
      </div>
      {fixed ? null : (
        <div className="flex flex-wrap items-start gap-2">
          <div className="flex flex-col gap-1">
            <Input
              aria-label={t('operatorPayments.currencies.other')}
              placeholder={t('operatorPayments.currencies.otherPlaceholder')}
              maxLength={3}
              className="w-44 font-tag"
              value={other}
              invalid={!!otherError}
              onChange={(e) => setOther(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addOther();
                }
              }}
            />
            {otherError ? <span className="text-sm text-danger-text">{otherError}</span> : null}
          </div>
          <Button onClick={addOther}>{t('operatorPayments.currencies.add')}</Button>
        </div>
      )}
      <p className="text-sm text-muted">{hint}</p>
      {error ? (
        <p role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** The first error of "Currencies accepted" (ours, or the API's at `/settings/currencies/{i}`). */
function currencyErrorOf(errors: KeyErrors): string | undefined {
  const key = Object.keys(errors).find(
    (k) => k === 'currencies' || k.startsWith('settings.currencies'),
  );
  return key ? errors[key] : undefined;
}

/** The currencies to send: the kind's own list when it is fixed (INR only), else what is ticked. */
function currenciesToSend(supported: readonly string[] | null | undefined, value: string[]) {
  return supported && supported.length === 1 ? [...supported] : value;
}

/**
 * ED-99: Stripe Tax. Off: our price is all the customer pays (an export of services, no foreign tax). On: Stripe adds
 * the tax of the customer's country where the account is registered for it, and our invoice shows it apart. We are
 * the seller with Stripe: registering and filing abroad stays ours (the accountant decides).
 */
function StripeTaxField({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1">
      <Checkbox
        name="stripe_tax"
        checked={value}
        onCheckedChange={(v) => onChange(v === true)}
        label={t('operatorPayments.addDialog.stripeTax')}
      />
      <p className="text-sm text-muted">{t('operatorPayments.addDialog.stripeTaxHint')}</p>
    </div>
  );
}

/** ED-89: the tax category of the two products Paddle sells (it must be enabled on the Paddle account). */
function TaxCategorySelect({
  value,
  onChange,
}: {
  value: PaddleTaxCategory;
  onChange: (value: PaddleTaxCategory) => void;
}) {
  const { t } = useI18n();
  return (
    <Field
      label={t('operatorPayments.addDialog.paddleTaxCategory')}
      hint={t('operatorPayments.addDialog.paddleTaxCategoryHint')}
      hideOptional
    >
      {(control) => (
        <Select
          {...control}
          name="tax_category"
          value={value}
          onValueChange={(v) =>
            onChange(
              (PADDLE_TAX_CATEGORIES as readonly string[]).includes(v)
                ? (v as PaddleTaxCategory)
                : 'saas',
            )
          }
          options={PADDLE_TAX_CATEGORIES.map((c) => ({
            value: c,
            label: t(`operatorPayments.taxCategories.${c}`),
          }))}
        />
      )}
    </Field>
  );
}

/**
 * The account's mode where the key id does not say it (Cashfree: sandbox or production; PayU: test.payu.in or
 * secure.payu.in), with the kind's own hint.
 */
function ModeSelect({
  value,
  onChange,
  hint,
}: {
  value: 'test' | 'live';
  onChange: (value: 'test' | 'live') => void;
  hint: string;
}) {
  const { t } = useI18n();
  return (
    <Field label={t('operatorPayments.addDialog.mode')} hint={hint} hideOptional>
      {(control) => (
        <Select
          {...control}
          name="mode"
          value={value}
          onValueChange={(v) => onChange(v === 'live' ? 'live' : 'test')}
          options={[
            { value: 'test', label: t('operatorPayments.modes.test') },
            { value: 'live', label: t('operatorPayments.modes.live') },
          ]}
        />
      )}
    </Field>
  );
}

/** The webhook URL to set on the provider's dashboard, with Copy. */
function WebhookUrl({ url }: { url: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id="provider-webhook-label">
        {t('operatorPayments.addDialog.webhookUrl')}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <code
          aria-labelledby="provider-webhook-label"
          className="min-w-0 flex-1 rounded-md border border-border bg-sunken px-3 py-2 font-tag text-sm break-all"
          data-testid="provider-webhook-url"
        >
          {url}
        </code>
        <Button size="sm" onClick={() => void copyText(url).then((ok) => setCopied(ok))}>
          {copied ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
          {copied ? t('operatorPayments.addDialog.copied') : t('operatorPayments.addDialog.copy')}
        </Button>
      </div>
    </div>
  );
}

type KeyErrors = Partial<Record<string, string>>;

/** The field errors of a refused save, by field (`key_id`, `secrets.key_secret`, `label`, `code`). */
function fieldErrorsOf(ui: UiError): KeyErrors {
  const out: KeyErrors = {};
  for (const fe of ui.fieldErrors) {
    const key = fe.pointer.replace(/^\//, '').replace(/\//g, '.');
    out[key] ??= fe.message;
  }
  return out;
}

/** Key id and the secret fields of a kind. */
function KeyFields({
  kind,
  info,
  keyId,
  secrets,
  errors,
  onKeyId,
  onSecret,
  keepHints,
}: {
  kind: PaymentProviderKind;
  info: PaymentProviderKindInfo | undefined;
  keyId: string;
  secrets: Record<string, string>;
  errors: KeyErrors;
  onKeyId: (value: string) => void;
  onSecret: (name: string, value: string) => void;
  /** Change keys: the saved secrets' last 4 characters (an empty field keeps the secret). */
  keepHints?: Record<string, string | null>;
}) {
  const { t } = useI18n();
  const hasKeyId = info?.key_id_label !== null && info?.key_id_label !== undefined;
  const names = info?.secrets ?? [];
  return (
    <>
      {hasKeyId ? (
        <Field
          label={
            kind === 'cashfree'
              ? t('operatorPayments.addDialog.appId')
              : kind === 'payu'
                ? t('operatorPayments.addDialog.payuKeyId')
                : kind === 'paddle'
                  ? t('operatorPayments.addDialog.paddleToken')
                  : kind === 'stripe'
                    ? t('operatorPayments.addDialog.stripePublishableKey')
                    : t('operatorPayments.addDialog.keyId')
          }
          hint={
            kind === 'razorpay'
              ? t('operatorPayments.addDialog.keyIdHint')
              : kind === 'cashfree'
                ? t('operatorPayments.addDialog.appIdHint')
                : kind === 'payu'
                  ? t('operatorPayments.addDialog.payuKeyIdHint')
                  : kind === 'paddle'
                    ? t('operatorPayments.addDialog.paddleTokenHint')
                    : kind === 'stripe'
                      ? t('operatorPayments.addDialog.stripePublishableKeyHint')
                      : undefined
          }
          required={!keepHints}
          error={errors.key_id}
        >
          {(control) => (
            <Input
              name="key_id"
              autoComplete="off"
              spellCheck={false}
              className="font-tag"
              value={keyId}
              onChange={(e) => onKeyId(e.target.value.trim())}
              {...control}
            />
          )}
        </Field>
      ) : null}
      {kind === 'paddle' && PADDLE_TOKEN.test(keyId) ? (
        // ED-89: the token says the environment (no choice to make)
        <p className="text-sm text-muted" data-testid="paddle-environment">
          {keyId.startsWith('live_')
            ? t('operatorPayments.addDialog.paddleLive')
            : t('operatorPayments.addDialog.paddleSandbox')}
        </p>
      ) : null}
      {kind === 'stripe' && STRIPE_KEY.test(keyId) ? (
        // ED-99: the publishable key says the mode; the secret key must be of the same mode (Test connection checks)
        <p className="text-sm text-muted" data-testid="stripe-mode">
          {keyId.startsWith('pk_live_')
            ? t('operatorPayments.addDialog.stripeLive')
            : t('operatorPayments.addDialog.stripeTest')}
        </p>
      ) : null}
      {names.map((name) => {
        const last4 = keepHints?.[name];
        const label = keepHints
          ? name === 'key_secret'
            ? t('operatorPayments.keysDialog.keySecretKeep', { last4: last4 ?? '' })
            : name === 'webhook_secret'
              ? t('operatorPayments.keysDialog.webhookSecretKeep', { last4: last4 ?? '' })
              : name === 'salt'
                ? t('operatorPayments.keysDialog.saltKeep', { last4: last4 ?? '' })
                : secretLabel(t, name)
          : kind === 'paddle' && name === 'webhook_secret'
            ? t('operatorPayments.addDialog.paddleNotificationSecret')
            : kind === 'stripe' && name === 'webhook_secret'
              ? t('operatorPayments.addDialog.stripeSigningSecret')
              : kind === 'stripe' && name === 'secret_key'
                ? t('operatorPayments.addDialog.stripeSecretKey')
                : secretLabel(t, name);
        return (
          <Field
            key={name}
            label={label}
            hint={
              kind === 'paddle' && name === 'webhook_secret'
                ? t('operatorPayments.addDialog.paddleNotificationSecretHint')
                : kind === 'paddle' && name === 'api_key'
                  ? t('operatorPayments.addDialog.paddleApiKeyHint')
                  : kind === 'stripe' && name === 'secret_key'
                    ? t('operatorPayments.addDialog.stripeSecretKeyHint')
                    : kind === 'stripe' && name === 'webhook_secret'
                      ? t('operatorPayments.addDialog.stripeSigningSecretHint')
                      : t('operatorPayments.addDialog.secretHint')
            }
            required={!keepHints}
            hideOptional={!!keepHints}
            error={errors[`secrets.${name}`]}
          >
            {(control) => (
              <Input
                type="password"
                name={name}
                autoComplete="new-password"
                spellCheck={false}
                value={secrets[name] ?? ''}
                onChange={(e) => onSecret(name, e.target.value)}
                {...control}
              />
            )}
          </Field>
        );
      })}
    </>
  );
}

/** Client checks of the key fields; `partial`: Change keys (empty fields keep what is saved). */
function checkKeys(
  t: Translator['t'],
  kind: PaymentProviderKind,
  info: PaymentProviderKindInfo | undefined,
  keyId: string,
  secrets: Record<string, string>,
  partial: boolean,
): KeyErrors {
  const found: KeyErrors = {};
  const hasKeyId = info?.key_id_label !== null && info?.key_id_label !== undefined;
  if (hasKeyId) {
    if (!keyId && !partial) found.key_id = t('operatorPayments.addDialog.keyIdInvalid');
    else if (keyId && kind === 'razorpay' && !RAZORPAY_KEY_ID.test(keyId))
      found.key_id = t('operatorPayments.addDialog.keyIdInvalid');
    else if (keyId && kind === 'cashfree' && !CASHFREE_APP_ID.test(keyId))
      found.key_id = t('operatorPayments.addDialog.appIdInvalid');
    else if (keyId && kind === 'payu' && !PAYU_KEY.test(keyId))
      found.key_id = t('operatorPayments.addDialog.payuKeyIdInvalid');
    else if (keyId && kind === 'paddle' && !PADDLE_TOKEN.test(keyId))
      found.key_id = t('operatorPayments.addDialog.paddleTokenInvalid');
    else if (keyId && kind === 'stripe' && !STRIPE_KEY.test(keyId))
      found.key_id = t('operatorPayments.addDialog.stripePublishableKeyInvalid');
  }
  for (const name of info?.secrets ?? []) {
    const value = secrets[name] ?? '';
    if ((!partial || value) && value.length < 8)
      found[`secrets.${name}`] = t('operatorPayments.addDialog.secretShort');
  }
  return found;
}

type AddStep = 'kind' | 'keys' | 'code' | 'done';

/**
 * Add provider in three steps (ED-85): the kind (Razorpay, Cashfree, PayU, Paddle, Stripe; the test provider where
 * it is available), the name, the key id, the secrets (password fields), test or live for PayU (its key does
 * not say) and an optional payment method restriction, then the operator's authenticator code. Afterwards the webhook URL to set on the provider's
 * dashboard, and Test connection. 0.8.6: a kind that already has accounts says so under its name ("Already added:
 * RP (Test, Enabled)"), so a second account of it is deliberate.
 */
export function AddProviderDialog({
  open,
  kinds,
  providers = [],
  onClose,
  onAdded,
  onTest,
  onSessionEnded,
}: {
  open: boolean;
  kinds: PaymentProviderKindInfo[];
  /** The accounts already added (the page's list), for the "Already added" note. */
  providers?: readonly PaymentProvider[];
  onClose: () => void;
  onAdded: (provider: PaymentProvider) => void;
  onTest: (provider: PaymentProvider) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<AddStep>('kind');
  const [kind, setKind] = useState<PaymentProviderKind>('razorpay');
  const [label, setLabel] = useState('');
  const [keyId, setKeyId] = useState('');
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [method, setMethod] = useState<PaymentMethodRestriction>(null);
  const [currencies, setCurrencies] = useState<string[]>(['INR']);
  const [taxCategory, setTaxCategory] = useState<PaddleTaxCategory>('saas');
  const [stripeTax, setStripeTax] = useState(false);
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<KeyErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<PaymentProvider | null>(null);

  const shown = KIND_ORDER.map((k) => kinds.find((i) => i.kind === k)).filter(
    (i): i is PaymentProviderKindInfo => !!i && (i.kind !== 'fake' || i.available),
  );
  const info = kinds.find((i) => i.kind === kind);

  const reset = () => {
    setStep('kind');
    setKind('razorpay');
    setLabel('');
    setKeyId('');
    setSecrets({});
    setMethod(null);
    setCurrencies(['INR']);
    setTaxCategory('saas');
    setStripeTax(false);
    setMode('test');
    setCode('');
    setErrors({});
    setFormError(null);
    setBusy(false);
    setAdded(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const toCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkKeys(t, kind, info, keyId, secrets, false);
    if (!label.trim()) found.label = t('operatorPayments.addDialog.labelRequired');
    if (currenciesToSend(info?.currencies, currencies).length === 0)
      found.currencies = t('operatorPayments.currencies.required');
    setErrors(found);
    if (Object.keys(found).length === 0) setStep('code');
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!CODE.test(code)) {
      setErrors({ code: t('operatorPayments.code.invalid') });
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const provider = await paymentProvidersApi.add({
        kind,
        label: label.trim(),
        // Razorpay's key id says its mode; a Cashfree or PayU account's mode is chosen here (a TEST app id is test)
        ...(kind === 'cashfree' || kind === 'payu' ? { mode } : {}),
        ...(keyId ? { key_id: keyId } : {}),
        secrets: Object.fromEntries(
          (info?.secrets ?? []).map((name) => [name, secrets[name] ?? '']),
        ),
        // ED-89: Paddle's own checkout offers its methods; its products' tax category instead
        settings:
          kind === 'paddle'
            ? {
                method: null,
                currencies: currenciesToSend(info?.currencies, currencies),
                tax_category: taxCategory,
              }
            : kind === 'stripe'
              ? // ED-99: Stripe Checkout offers its methods; Stripe Tax on or off instead
                {
                  method: null,
                  currencies: currenciesToSend(info?.currencies, currencies),
                  stripe_tax: stripeTax,
                }
              : { method, currencies: currenciesToSend(info?.currencies, currencies) },
        code,
      });
      setAdded(provider);
      setStep('done');
      onAdded(provider);
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.code === 'mfa-invalid-code') {
        setErrors({ code: t('operatorPayments.code.wrong') });
        setCode('');
        return;
      }
      const byField = fieldErrorsOf(ui);
      if (Object.keys(byField).some((k) => k !== 'code')) {
        // a refused key: back to the keys, with the server's words on the field
        setErrors(byField);
        setStep('keys');
        return;
      }
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  const stepText =
    step === 'kind'
      ? t('operatorPayments.addDialog.stepKind')
      : step === 'keys'
        ? t('operatorPayments.addDialog.stepKeys')
        : step === 'code'
          ? t('operatorPayments.addDialog.stepCode')
          : added?.kind === 'cashfree'
            ? t('operatorPayments.addDialog.doneDescriptionCashfree')
            : added?.kind === 'payu'
              ? t('operatorPayments.addDialog.payuDoneDescription')
              : added?.kind === 'paddle'
                ? t('operatorPayments.addDialog.paddleDoneDescription')
                : added?.kind === 'stripe'
                  ? t('operatorPayments.addDialog.stripeDoneDescription')
                  : t('operatorPayments.addDialog.doneDescription');

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent size="lg" data-testid="add-provider-dialog">
        <DialogHeader>
          <DialogTitle>
            {step === 'done' && added
              ? t('operatorPayments.addDialog.doneTitle', { name: added.label })
              : t('operatorPayments.addDialog.title')}
          </DialogTitle>
          <DialogDescription>{stepText}</DialogDescription>
        </DialogHeader>
        {step === 'kind' ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setStep('keys');
            }}
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">{t('operatorPayments.addDialog.kindLegend')}</legend>
              {shown.map((k) => (
                <KindOption
                  key={k.kind}
                  kind={k.kind}
                  available={k.available}
                  existing={accountsOfKind(providers, k.kind)}
                  checked={kind === k.kind}
                  onSelect={() => {
                    setKind(k.kind);
                    setCurrencies(defaultCurrencies(k.kind));
                  }}
                />
              ))}
            </fieldset>
            <DialogFooter>
              <Button onClick={close}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary" disabled={!info?.available}>
                {t('operatorPayments.addDialog.next')}
              </Button>
            </DialogFooter>
          </form>
        ) : step === 'keys' ? (
          <form className="flex flex-col gap-4" noValidate onSubmit={toCode}>
            <Field
              label={t('operatorPayments.addDialog.label')}
              hint={t('operatorPayments.addDialog.labelHint')}
              required
              error={errors.label}
            >
              {(control) => (
                <Input
                  name="label"
                  autoComplete="off"
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  {...control}
                />
              )}
            </Field>
            {kind === 'cashfree' ? (
              <ModeSelect
                value={mode}
                onChange={setMode}
                hint={t('operatorPayments.addDialog.modeHint')}
              />
            ) : null}
            <KeyFields
              kind={kind}
              info={info}
              keyId={keyId}
              secrets={secrets}
              errors={errors}
              onKeyId={setKeyId}
              onSecret={(name, value) => setSecrets((s) => ({ ...s, [name]: value }))}
            />
            {kind === 'payu' ? (
              <ModeSelect
                value={mode}
                onChange={setMode}
                hint={t('operatorPayments.addDialog.payuModeHint')}
              />
            ) : null}
            {kind === 'paddle' ? (
              <TaxCategorySelect value={taxCategory} onChange={setTaxCategory} />
            ) : kind === 'stripe' ? (
              <StripeTaxField value={stripeTax} onChange={setStripeTax} />
            ) : (
              <MethodSelect value={method} onChange={setMethod} />
            )}
            <CurrenciesField
              kind={kind}
              supported={info?.currencies}
              value={currencies}
              onChange={setCurrencies}
              error={currencyErrorOf(errors)}
            />
            <DialogFooter>
              <Button onClick={() => setStep('kind')}>
                {t('operatorPayments.addDialog.back')}
              </Button>
              <Button type="submit" variant="primary">
                {t('operatorPayments.addDialog.next')}
              </Button>
            </DialogFooter>
          </form>
        ) : step === 'code' ? (
          <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void save(e)}>
            <CodeField value={code} onChange={setCode} error={errors.code} />
            <FormError
              message={formError ? uiErrorText(t, formError) : null}
              requestId={formError?.requestId}
            />
            <DialogFooter>
              <Button onClick={() => setStep('keys')}>
                {t('operatorPayments.addDialog.back')}
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                {t('operatorPayments.addDialog.save')}
              </Button>
            </DialogFooter>
          </form>
        ) : added ? (
          <div className="flex flex-col gap-4">
            <WebhookUrl url={added.webhook_url} />
            {added.kind === 'cashfree' ? (
              <p className="text-sm text-muted">
                {t('operatorPayments.addDialog.cashfreeWebhookNote')}
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={close}>{t('operatorPayments.addDialog.close')}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const provider = added;
                  reset();
                  onTest(provider);
                }}
              >
                {t('operatorPayments.addDialog.testNow')}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** One kind as a radio card: its name, a line about it, "Coming soon" when it cannot be added yet. */
function KindOption({
  kind,
  available,
  checked,
  existing = [],
  onSelect,
}: {
  kind: PaymentProviderKind;
  available: boolean;
  existing?: ReadonlyArray<Pick<PaymentProvider, 'label' | 'mode' | 'status'>>;
  checked: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const hint: ReactNode =
    kind === 'razorpay'
      ? t('operatorPayments.addDialog.razorpayHint')
      : kind === 'cashfree' && available
        ? t('operatorPayments.addDialog.cashfreeHint')
        : kind === 'payu' && available
          ? t('operatorPayments.addDialog.payuHint')
          : kind === 'paddle' && available
            ? t('operatorPayments.addDialog.paddleHint')
            : kind === 'stripe' && available
              ? t('operatorPayments.addDialog.stripeHint')
              : kind === 'fake'
                ? t('operatorPayments.addDialog.fakeHint')
                : null;
  return (
    <label
      className={cn(
        'flex items-start gap-3 rounded-md border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus',
        available ? 'cursor-pointer hover:bg-sunken' : 'cursor-not-allowed opacity-70',
        checked && available ? 'border-primary bg-primary-subtle' : 'border-border',
      )}
    >
      <input
        type="radio"
        name="provider-kind"
        value={kind}
        checked={checked && available}
        disabled={!available}
        onChange={onSelect}
        className="mt-1 size-4 accent-(--color-primary)"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 font-medium text-text">
          {t(`operatorPayments.kinds.${kind}`)}
          {available ? null : (
            <Badge tone="neutral">{t('operatorPayments.addDialog.comingSoon')}</Badge>
          )}
        </span>
        {hint ? <span className="text-sm text-muted">{hint}</span> : null}
        {existing.length > 0 ? (
          <span className="text-sm text-warning-text" data-testid={`already-added-${kind}`}>
            {t('operatorPayments.addDialog.alreadyAdded', {
              accounts: existing
                .map((a) =>
                  t('operatorPayments.addDialog.alreadyAddedAccount', {
                    name: a.label,
                    mode: t(`operatorPayments.modes.${a.mode}`),
                    status: t(`operatorPayments.statuses.${a.status}`),
                  }),
                )
                .join('; '),
            })}
          </span>
        ) : null}
      </span>
    </label>
  );
}

/** Change keys (ED-85): a new key id and/or new secrets, then the authenticator code. */
export function ChangeKeysDialog({
  provider,
  kinds,
  onClose,
  onChanged,
  onSessionEnded,
}: {
  provider: PaymentProvider | null;
  kinds: PaymentProviderKindInfo[];
  onClose: () => void;
  onChanged: (provider: PaymentProvider) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(provider);
  const [step, setStep] = useState<'keys' | 'code'>('keys');
  const [keyId, setKeyId] = useState('');
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<KeyErrors>({});
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (provider && provider !== shown) {
    setShown(provider);
    setStep('keys');
    setKeyId(provider.key_id ?? '');
    setSecrets({});
    setCode('');
    setErrors({});
    setFormError(null);
  }
  const kind = shown?.kind ?? 'razorpay';
  const info = kinds.find((i) => i.kind === kind) ?? {
    kind,
    available: true,
    key_id_label: shown?.key_id ? 'Key id' : null,
    secrets: shown?.secrets.map((s) => s.name) ?? [],
    currencies: null,
  };
  const keyIdChanged = !!shown && keyId !== (shown.key_id ?? '');
  const newSecrets = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== ''));

  const toCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkKeys(t, kind, info, keyId, secrets, true);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    if (!keyIdChanged && Object.keys(newSecrets).length === 0) {
      setErrors({ form: t('operatorPayments.keysDialog.nothingChanged') });
      return;
    }
    setStep('code');
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!shown) return;
    if (!CODE.test(code)) {
      setErrors({ code: t('operatorPayments.code.invalid') });
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const updated = await paymentProvidersApi.update(shown.id, {
        ...(keyIdChanged ? { key_id: keyId } : {}),
        ...(Object.keys(newSecrets).length > 0 ? { secrets: newSecrets } : {}),
        code,
      });
      onChanged(updated);
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      if (ui.code === 'mfa-invalid-code') {
        setErrors({ code: t('operatorPayments.code.wrong') });
        setCode('');
        return;
      }
      const byField = fieldErrorsOf(ui);
      if (Object.keys(byField).some((k) => k !== 'code')) {
        setErrors(byField);
        setStep('keys');
        return;
      }
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  const hints = Object.fromEntries((shown?.secrets ?? []).map((s) => [s.name, s.last4]));
  return (
    <Dialog open={provider !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {t('operatorPayments.keysDialog.title', { name: shown?.label ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {step === 'keys'
              ? t('operatorPayments.keysDialog.description')
              : t('operatorPayments.addDialog.stepCode')}
          </DialogDescription>
        </DialogHeader>
        {step === 'keys' ? (
          <form className="flex flex-col gap-4" noValidate onSubmit={toCode}>
            <KeyFields
              kind={kind}
              info={info}
              keyId={keyId}
              secrets={secrets}
              errors={errors}
              onKeyId={setKeyId}
              onSecret={(name, value) => setSecrets((s) => ({ ...s, [name]: value }))}
              keepHints={hints}
            />
            {errors.form ? (
              <p role="alert" className="text-sm text-danger-text">
                {errors.form}
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" variant="primary">
                {t('operatorPayments.keysDialog.next')}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void save(e)}>
            <CodeField value={code} onChange={setCode} error={errors.code} />
            <FormError
              message={formError ? uiErrorText(t, formError) : null}
              requestId={formError?.requestId}
            />
            <DialogFooter>
              <Button onClick={() => setStep('keys')}>
                {t('operatorPayments.addDialog.back')}
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                {t('operatorPayments.keysDialog.save')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Rename (and the first-payment method restriction): no authenticator code needed. */
export function RenameProviderDialog({
  provider,
  kinds,
  onClose,
  onRenamed,
  onSessionEnded,
}: {
  provider: PaymentProvider | null;
  /** 0.8.2: the kinds' own currencies (`kinds[].currencies`). */
  kinds: PaymentProviderKindInfo[];
  onClose: () => void;
  onRenamed: (provider: PaymentProvider) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(provider);
  const [label, setLabel] = useState('');
  const [method, setMethod] = useState<PaymentMethodRestriction>(null);
  const [stripeTax, setStripeTax] = useState(false);
  const [currencies, setCurrencies] = useState<string[]>(['INR']);
  const [currencyError, setCurrencyError] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (provider && provider !== shown) {
    setShown(provider);
    setLabel(provider.label);
    setMethod(provider.settings.method);
    setStripeTax(provider.settings.stripe_tax === true);
    setCurrencies([...(provider.settings.currencies ?? ['INR'])]);
    setCurrencyError(undefined);
    setError(undefined);
    setFormError(null);
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!shown) return;
    if (!label.trim()) {
      setError(t('operatorPayments.addDialog.labelRequired'));
      return;
    }
    const supported = kinds.find((k) => k.kind === shown.kind)?.currencies;
    const toSend = currenciesToSend(supported, currencies);
    if (toSend.length === 0) {
      setCurrencyError(t('operatorPayments.currencies.required'));
      return;
    }
    setCurrencyError(undefined);
    setBusy(true);
    setFormError(null);
    try {
      onRenamed(
        await paymentProvidersApi.update(shown.id, {
          label: label.trim(),
          settings:
            shown.kind === 'stripe'
              ? { method: null, currencies: toSend, stripe_tax: stripeTax }
              : { method, currencies: toSend },
        }),
      );
    } catch (err) {
      const ui = toOperatorError(err);
      if (onSessionEnded(ui)) return;
      const byField = fieldErrorsOf(ui);
      setError(byField.label);
      setCurrencyError(currencyErrorOf(byField));
      setFormError(ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={provider !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('operatorPayments.renameDialog.title', { name: shown?.label ?? '' })}
          </DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-4" noValidate onSubmit={(e) => void save(e)}>
          <Field label={t('operatorPayments.renameDialog.label')} required error={error}>
            {(control) => (
              <Input
                name="label"
                autoComplete="off"
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                {...control}
              />
            )}
          </Field>
          {shown?.kind === 'paddle' ? null : shown?.kind === 'stripe' ? (
            <StripeTaxField value={stripeTax} onChange={setStripeTax} />
          ) : (
            <MethodSelect value={method} onChange={setMethod} />
          )}
          {shown ? (
            <CurrenciesField
              kind={shown.kind}
              supported={kinds.find((k) => k.kind === shown.kind)?.currencies}
              value={currencies}
              onChange={setCurrencies}
              error={currencyError}
            />
          ) : null}
          <FormError
            message={formError ? uiErrorText(t, formError) : null}
            requestId={formError?.requestId}
          />
          <DialogFooter>
            <Button onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" loading={busy}>
              {t('operatorPayments.renameDialog.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Remove a provider (confirmation). While something uses it the API answers `409 provider-in-use` with the counts:
 * the dialog says what uses it and offers Disable instead.
 */
export function RemoveProviderDialog({
  provider,
  onClose,
  onRemoved,
  onDisable,
  onSessionEnded,
}: {
  provider: PaymentProvider | null;
  onClose: () => void;
  onRemoved: (provider: PaymentProvider) => void;
  onDisable: (provider: PaymentProvider) => void;
  onSessionEnded: (ui: UiError) => boolean;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(provider);
  const [inUse, setInUse] = useState<ProviderInUse | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  if (provider && provider !== shown) {
    setShown(provider);
    setInUse(null);
    setError(null);
  }
  const name = shown?.label ?? '';

  const remove = async () => {
    if (!shown) return;
    setBusy(true);
    setError(null);
    try {
      await paymentProvidersApi.remove(shown.id);
      onRemoved(shown);
    } catch (err) {
      const counts = providerInUseOf(err);
      if (counts) {
        setInUse(counts);
        return;
      }
      const ui = toOperatorError(err);
      if (!onSessionEnded(ui)) setError(ui);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={provider !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('operatorPayments.removeDialog.title', { name })}</DialogTitle>
          <DialogDescription>{t('operatorPayments.removeDialog.description')}</DialogDescription>
        </DialogHeader>
        {inUse ? (
          <div data-testid="provider-in-use">
            <Banner tone="warning">
              {t('operatorPayments.removeDialog.inUse', {
                name,
                subscriptions: t('operatorPayments.usage.subscriptions', {
                  count: inUse.subscriptions,
                }),
                mandates: t('operatorPayments.usage.mandates', { count: inUse.mandates }),
                pending: t('operatorPayments.usage.pending', { count: inUse.pending_payments }),
              })}
            </Banner>
          </div>
        ) : null}
        <FormError message={error ? uiErrorText(t, error) : null} requestId={error?.requestId} />
        <DialogFooter>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          {inUse ? (
            shown?.status === 'enabled' ? (
              <Button variant="primary" onClick={() => shown && onDisable(shown)}>
                {t('operatorPayments.removeDialog.disableInstead')}
              </Button>
            ) : null
          ) : (
            <Button variant="danger" loading={busy} onClick={() => void remove()}>
              {t('operatorPayments.removeDialog.confirm')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
