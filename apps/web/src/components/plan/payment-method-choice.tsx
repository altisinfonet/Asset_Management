'use client';

import { CreditCard, Smartphone } from 'lucide-react';
import { useId } from 'react';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import type { PaymentMethod } from '@/lib/plan/api';

const OPTION =
  'flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border-strong bg-surface p-3 hover:bg-sunken has-[:checked]:border-primary has-[:checked]:bg-primary-subtle has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:disabled]:hover:bg-surface';

/** A mobile number as the API takes it: digits, optionally with + and the country code. */
export const MOBILE_NUMBER = /^\+?[0-9]{8,15}$/;

/** Whether the payment page must ask card or UPI AutoPay first: the provider allows both (0.7.1). */
export function needsMethodChoice(methods: readonly PaymentMethod[] | undefined): boolean {
  return (methods?.length ?? 0) > 1;
}

/** The method chosen first: card when a mobile number is known (a card e-mandate needs one), else UPI AutoPay. */
export function defaultMethod(
  methods: readonly PaymentMethod[] | undefined,
  hasPhone: boolean,
): PaymentMethod | undefined {
  if (!needsMethodChoice(methods)) return undefined;
  return hasPhone ? 'card' : 'upi';
}

export interface PaymentMethodChoiceProps {
  value: PaymentMethod | undefined;
  onChange: (method: PaymentMethod) => void;
  /**
   * Where the mobile number a card needs comes from: `billing` (the organisation's billing details: without one,
   * card is not offered and the hint says where to add it) or `input` (a sign-up: a field shows when card is chosen,
   * or always when the provider needs the number whatever is chosen: `always`, 0.7.2 `phone_required`).
   */
  phone:
    | { kind: 'billing'; onFile: boolean }
    | {
        kind: 'input';
        value: string;
        onChange: (value: string) => void;
        error?: string;
        always?: boolean;
      };
  disabled?: boolean;
  className?: string;
}

/**
 * "Pay by card" or "UPI AutoPay" before the payment page opens (0.7.1, ED-85 fix): the provider's recurring order
 * carries one method, so where it allows both the customer chooses first. Shown only when `payment_methods` has two.
 */
export function PaymentMethodChoice({
  value,
  onChange,
  phone,
  disabled = false,
  className,
}: PaymentMethodChoiceProps) {
  const { t } = useI18n();
  const name = useId();
  const cardBlocked = phone.kind === 'billing' && !phone.onFile;
  const options = [
    {
      method: 'card' as const,
      icon: CreditCard,
      label: t('plan.method.card'),
      hint: t('plan.method.cardHint'),
      blocked: cardBlocked,
    },
    {
      method: 'upi' as const,
      icon: Smartphone,
      label: t('plan.method.upi'),
      hint: t('plan.method.upiHint'),
      blocked: false,
    },
  ];
  return (
    <fieldset
      className={cn('flex min-w-0 flex-col gap-2', className)}
      data-testid="payment-method-choice"
    >
      <legend className="mb-2 text-base font-medium text-text">{t('plan.method.legend')}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.method} className={OPTION} data-testid={`payment-method-${o.method}`}>
            <input
              type="radio"
              name={name}
              value={o.method}
              checked={value === o.method}
              disabled={disabled || o.blocked}
              onChange={() => onChange(o.method)}
              className="mt-1 size-4 shrink-0 accent-primary"
            />
            <o.icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />
            <span className="flex min-w-0 flex-col">
              <span className="text-base font-medium text-text">{o.label}</span>
              <span className="text-sm text-muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {cardBlocked ? (
        <p className="text-sm text-muted" data-testid="payment-method-phone-needed">
          {t('plan.method.phoneNeeded')}
        </p>
      ) : null}
      {phone.kind === 'input' && (phone.always || value === 'card') ? (
        <PayerPhoneField
          value={phone.value}
          onChange={phone.onChange}
          error={phone.error}
          always={phone.always === true}
          disabled={disabled}
        />
      ) : null}
    </fieldset>
  );
}

/**
 * The payer's mobile number on a paid sign-up and "Create an organisation" (0.7.1 for a card; 0.7.2 whenever the
 * routed provider needs it: Cashfree, PayU). Checked like Billing details (`MOBILE_NUMBER`); the page saves nothing
 * itself: the API keeps it with the organisation's subscription and shows it in Billing details.
 */
export function PayerPhoneField({
  value,
  onChange,
  error,
  always = false,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  /** The provider needs it for every payment (its hint says why); otherwise only a card needs it. */
  always?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Field
      label={t('plan.method.phone')}
      hint={always ? t('plan.method.phoneHintRequired') : t('plan.method.phoneHint')}
      required
      error={error}
    >
      {(control) => (
        <Input
          name="payer_phone"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          maxLength={16}
          placeholder="+91 98765 43210"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          {...control}
        />
      )}
    </Field>
  );
}
