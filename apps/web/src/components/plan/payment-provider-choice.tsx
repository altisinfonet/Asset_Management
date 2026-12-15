'use client';

import { useId } from 'react';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import type { PaymentProviderOption } from '@/lib/plan/api';

const OPTION =
  'flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border-strong bg-surface p-3 hover:bg-sunken has-[:checked]:border-primary has-[:checked]:bg-primary-subtle has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:disabled]:hover:bg-surface';

/** A provider's key in the page (the built-in test provider of a development server has no id). */
export const providerKey = (p: Pick<PaymentProviderOption, 'id' | 'kind'>): string =>
  p.id ?? `builtin:${p.kind}`;

/** Whether the customer chooses the provider: more than one is offered (ED-88). */
export function needsProviderChoice(
  providers: readonly PaymentProviderOption[] | undefined,
): boolean {
  return (providers?.length ?? 0) > 1;
}

/** The provider chosen (by its key), else the first offered (the operator's preferred one, preselected). */
export function chosenProvider(
  providers: readonly PaymentProviderOption[] | undefined,
  key: string | undefined,
): PaymentProviderOption | undefined {
  if (!providers || providers.length === 0) return undefined;
  return providers.find((p) => providerKey(p) === key) ?? providers[0];
}

/** What a request sends for the chosen provider: its id, when a choice was shown and it has one. */
export function providerIdToSend(
  providers: readonly PaymentProviderOption[] | undefined,
  chosen: PaymentProviderOption | undefined,
): string | undefined {
  return needsProviderChoice(providers) && chosen?.id ? chosen.id : undefined;
}

export interface PaymentProviderChoiceProps {
  providers: readonly PaymentProviderOption[];
  /** The chosen provider's key (`providerKey`); undefined: the first. */
  value: string | undefined;
  onChange: (key: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * "Pay with" (0.8.0, ED-88): the payment providers the operator offers for the customer's currency and country, in the
 * operator's order, the first preselected; each with the methods it takes. Shown only when more than one is offered;
 * the card / UPI AutoPay choice and the mobile number then follow the chosen one.
 */
export function PaymentProviderChoice({
  providers,
  value,
  onChange,
  disabled = false,
  className,
}: PaymentProviderChoiceProps) {
  const { t } = useI18n();
  const name = useId();
  const chosen = chosenProvider(providers, value);
  const methodsText = (p: PaymentProviderOption) => {
    const has = (m: 'card' | 'upi') => p.methods.includes(m);
    if (has('card') && has('upi')) return t('plan.provider.cardOrUpi');
    if (has('card')) return t('plan.provider.cardOnly');
    if (has('upi')) return t('plan.provider.upiOnly');
    return t('plan.provider.ownPage');
  };
  return (
    <fieldset
      className={cn('flex min-w-0 flex-col gap-2', className)}
      data-testid="payment-provider-choice"
    >
      <legend className="mb-2 text-base font-medium text-text">{t('plan.provider.legend')}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {providers.map((p, i) => {
          const key = providerKey(p);
          return (
            <label key={key} className={OPTION} data-testid={`payment-provider-${p.kind}`}>
              <input
                type="radio"
                name={name}
                value={key}
                checked={chosen ? providerKey(chosen) === key : i === 0}
                disabled={disabled}
                onChange={() => onChange(key)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-sunken text-sm font-semibold text-text"
              >
                {p.label.slice(0, 1).toUpperCase()}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-base font-medium text-text">
                  {p.label}
                  {i === 0 ? (
                    <span className="ml-2 text-sm font-normal text-muted">
                      {t('plan.provider.suggested')}
                    </span>
                  ) : null}
                </span>
                <span className="text-sm text-muted">{methodsText(p)}</span>
                {p.phone_required ? (
                  <span className="text-sm text-muted">{t('plan.provider.needsPhone')}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
