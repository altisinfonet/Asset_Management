'use client';

import { ApiError } from '@assettracker/api-client';
import { Building2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  defaultMethod,
  MOBILE_NUMBER,
  needsMethodChoice,
  PayerPhoneField,
  PaymentMethodChoice,
} from '@/components/plan/payment-method-choice';
import {
  chosenProvider,
  needsProviderChoice,
  PaymentProviderChoice,
  providerIdToSend,
  providerKey,
} from '@/components/plan/payment-provider-choice';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { errorCode, isStatus } from '@/lib/auth/messages';
import { uiErrorText } from '@/lib/error-text';
import type {
  CardPlan,
  CreateOrganisationStep,
  OpenInvitation,
  PaymentChoice,
  PaymentMethod,
} from '@/lib/plan/api';
import { CheckoutLoadError } from '@/lib/plan/razorpay-checkout';

/** Refusals of a paid creation whose own words (`detail`) say what to do (ED-79). */
const PAYMENT_PROBLEMS: readonly string[] = [
  'payment-verification-failed',
  'payment-provider-error',
  'checkout-unavailable',
];

/** What the step does; the page (sign-up link) and the user menu (signed in) each bring their own. */
export interface CreateOrganisationActions {
  /** Creates the organisation on Free; resolves once the caller is on its way there. */
  create: (organisationName: string) => Promise<void>;
  /**
   * A paid plan: the placeholder checkout of the fake provider, or Razorpay Checkout first (ED-79).
   * `dismissed`: the person closed the payment page, nothing was created. `choice`: card or UPI AutoPay (0.7.1)
   * and, for a card, the payer's mobile number.
   */
  checkout: (
    organisationName: string,
    plan: CardPlan,
    choice?: PaymentChoice,
  ) => Promise<void | 'dismissed'>;
  join: (invitation: OpenInvitation) => Promise<void>;
}

export interface CreateOrganisationStepProps {
  step: CreateOrganisationStep;
  actions: CreateOrganisationActions;
  /** 2 under a page's `h1`, 3 in a dialog (its title is the `h2`). */
  headingLevel?: 2 | 3;
  /** An error the step does not handle itself (a link that died): true when the caller took it. */
  onUnhandled?: (err: unknown) => boolean;
}

const PAID: ReadonlyArray<{ key: CardPlan; name: string }> = [
  { key: 'starter', name: 'Starter' },
  { key: 'pro', name: 'Pro' },
];

type Busy = 'create' | CardPlan | `join:${string}` | null;

interface Refusal {
  organisation: string;
  checkoutAvailable: boolean;
}

function refusalOf(err: unknown, fallbackName: string): Refusal | null {
  if (!(err instanceof ApiError) || err.code !== 'second-free-organisation') return null;
  const body = (typeof err.body === 'object' && err.body !== null ? err.body : {}) as Record<
    string,
    unknown
  >;
  return {
    organisation:
      typeof body.organisation_name === 'string' ? body.organisation_name : fallbackName,
    checkoutAvailable: body.checkout_available === true,
  };
}

/**
 * The second step of sign-up, "Create your organisation" (ED-78 and its amendment of 2026-12-09), and
 * the same step in the user menu's "Create an organisation". The organisations that invited the email
 * come first, each with Join, so an invited person joins instead of creating a duplicate; then the
 * organisation's name. One Free organisation per person (decision 30): a second one is refused, and
 * the person chooses a paid plan for it: Razorpay Checkout (ED-79), or the placeholder checkout of the fake
 * provider in development. There is no customer
 * request for approval (founder decision 2026-12-10); an exception is the operator creating the
 * organisation by hand.
 */
export function CreateOrganisationStepView({
  step,
  actions,
  headingLevel = 2,
  onUnhandled,
}: CreateOrganisationStepProps) {
  const { t, formatDate } = useI18n();
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  const [name, setName] = useState(step.organisation_name ?? '');
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  /** Set once an action succeeded: the caller is leaving the page, nothing more may be clicked. */
  const [leaving, setLeaving] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [invitations, setInvitations] = useState(step.invitations);
  /** The payment page of a paid plan was closed without paying (ED-79). */
  const [notPaid, setNotPaid] = useState(false);
  /** 0.8.0 (ED-88): the payment provider, where several are offered (the first preselected). */
  const providers = step.payment_providers ?? [];
  const [providerChoice, setProviderChoice] = useState<string | undefined>();
  const provider = chosenProvider(providers, providerChoice);
  /** 0.7.1: card or UPI AutoPay before the payment page (the chosen provider's), and the mobile number a card needs. */
  const methods = provider?.methods ?? step.payment_methods ?? [];
  const [chosenMethod, setMethod] = useState<PaymentMethod | undefined>(() =>
    defaultMethod(methods, false),
  );
  // a provider that does not take the method chosen with another one: its own default
  const method =
    chosenMethod && methods.includes(chosenMethod) ? chosenMethod : defaultMethod(methods, false);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  /** 0.7.2: the provider needs the mobile number whatever is chosen (Cashfree, PayU): asked with the plan. */
  const phoneAlways = (provider?.phone_required ?? step.phone_required) === true;
  const phoneInvalid = () =>
    t(phoneAlways ? 'plan.method.phoneInvalidRequired' : 'plan.method.phoneInvalid');

  const fail = (err: unknown, organisation: string) => {
    const refused = refusalOf(err, organisation);
    if (refused) {
      setRefusal(refused);
      return;
    }
    if (onUnhandled?.(err)) return;
    const ui = toUiError(err);
    if (isStatus(err, 422) && ui.fieldErrors.some((f) => f.pointer === '/phone')) {
      setPhoneError(phoneInvalid());
    } else if (isStatus(err, 429)) {
      setFormError({ message: t('signup.errors.tooManyOrganisations'), requestId: ui.requestId });
    } else if (err instanceof CheckoutLoadError) {
      setFormError({ message: t('plan.checkout.loadFailed') });
    } else if (ui.code && PAYMENT_PROBLEMS.includes(ui.code)) {
      // the payment was not verified, Razorpay did not answer, or the plan has no price yet: the API says which
      setFormError({ message: uiErrorText(t, ui), requestId: ui.requestId });
    } else if (
      isStatus(err, 422) &&
      ui.fieldErrors.some((f) => f.pointer === '/organisation_name')
    ) {
      setNameError(t('signup.errors.organisationRequired'));
    } else {
      setFormError({ message: t('signup.verify.failed'), requestId: ui.requestId });
    }
  };

  /** Runs an action; `leave` (the default) keeps everything disabled while the caller navigates. */
  const run = async (
    which: Exclude<Busy, null>,
    organisation: string,
    action: () => Promise<'leave' | 'stay' | void>,
  ) => {
    setBusy(which);
    setFormError(null);
    try {
      if ((await action()) !== 'stay') setLeaving(true);
    } catch (err) {
      fail(err, organisation);
    } finally {
      setBusy(null);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t('signup.errors.organisationRequired'));
      document.querySelector<HTMLInputElement>('input[name="organisation_name"]')?.focus();
      return;
    }
    setNameError(undefined);
    void run('create', trimmed, () => actions.create(trimmed));
  };

  const join = (invitation: OpenInvitation) =>
    run(`join:${invitation.id}`, invitation.organisation_name, async () => {
      try {
        await actions.join(invitation);
        return 'leave';
      } catch (err) {
        const code = errorCode(err);
        if ((isStatus(err, 404) && code !== 'token-invalid') || code === 'invitation-expired') {
          // the invitation was withdrawn, accepted or expired meanwhile: it leaves the list
          setInvitations((list) => list.filter((i) => i.id !== invitation.id));
          setFormError({ message: t('signup.step.joinGone') });
          return 'stay';
        }
        throw err;
      }
    });

  const disabled = busy !== null || leaving;

  if (refusal) {
    return (
      <SecondFree
        refusal={refusal}
        busy={busy}
        disabled={disabled}
        heading={Heading}
        error={formError}
        notPaid={notPaid}
        choice={
          <>
            {needsProviderChoice(providers) ? (
              <PaymentProviderChoice
                providers={providers}
                value={provider ? providerKey(provider) : undefined}
                onChange={(key) => {
                  setProviderChoice(key);
                  setPhoneError(undefined);
                }}
                disabled={disabled}
              />
            ) : null}
            {needsMethodChoice(methods) ? (
              <PaymentMethodChoice
                value={method}
                onChange={(m) => {
                  setMethod(m);
                  setPhoneError(undefined);
                }}
                phone={{
                  kind: 'input',
                  value: phone,
                  onChange: (v) => {
                    setPhone(v);
                    setPhoneError(undefined);
                  },
                  error: phoneError,
                  always: phoneAlways,
                }}
                disabled={disabled}
              />
            ) : phoneAlways ? (
              <PayerPhoneField
                value={phone}
                onChange={(v) => {
                  setPhone(v);
                  setPhoneError(undefined);
                }}
                error={phoneError}
                always
                disabled={disabled}
              />
            ) : null}
          </>
        }
        onCheckout={(plan) => {
          setNotPaid(false);
          const chosen = needsMethodChoice(methods) ? method : undefined;
          const number = phone.replace(/[\s-]/g, '');
          const needsPhone = phoneAlways || chosen === 'card';
          if (needsPhone && !MOBILE_NUMBER.test(number)) {
            setPhoneError(phoneInvalid());
            document.querySelector<HTMLInputElement>('input[name="payer_phone"]')?.focus();
            return;
          }
          const providerId = providerIdToSend(providers, provider);
          const choice: PaymentChoice | undefined =
            chosen || needsPhone || providerId
              ? {
                  ...(chosen ? { method: chosen } : {}),
                  ...(needsPhone ? { phone: number } : {}),
                  ...(providerId ? { providerId } : {}),
                }
              : undefined;
          void run(plan, refusal.organisation, async () => {
            if ((await actions.checkout(refusal.organisation, plan, choice)) !== 'dismissed')
              return 'leave';
            // the payment page was closed: nothing was created, the person stays on this step
            setNotPaid(true);
            return 'stay';
          });
        }}
        onBack={() => {
          setRefusal(null);
          setFormError(null);
          setNotPaid(false);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {invitations.length > 0 ? (
        <section aria-labelledby="step-invited" className="flex flex-col gap-2">
          <Heading id="step-invited" className="text-base font-semibold text-text">
            {t('signup.step.invitedTitle')}
          </Heading>
          <p className="text-sm text-muted">{t('signup.step.invitedHint')}</p>
          <ul className="flex flex-col gap-2">
            {invitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap items-center gap-3 rounded-md border border-border-strong px-3 py-2"
              >
                <Building2 aria-hidden className="size-5 shrink-0 text-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-base font-medium break-words">
                    {invitation.organisation_name}
                  </span>
                  <span className="text-sm text-muted">
                    {t('signup.step.invitedAs', { role: invitation.role_name })} ·{' '}
                    {formatDate(invitation.expires_at)}
                  </span>
                </span>
                <Button
                  variant="primary"
                  aria-label={t('signup.step.joinLabel', {
                    organisation: invitation.organisation_name,
                  })}
                  loading={busy === `join:${invitation.id}`}
                  disabled={disabled}
                  onClick={() => void join(invitation)}
                >
                  {t('signup.step.join')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section
        aria-labelledby={invitations.length > 0 ? 'step-create' : undefined}
        className="flex flex-col gap-3"
      >
        {invitations.length > 0 ? (
          <Heading id="step-create" className="text-base font-semibold text-text">
            {t('signup.step.orCreate')}
          </Heading>
        ) : null}
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field
            label={t('signup.step.organisation')}
            hint={t('signup.step.organisationHint')}
            required
            error={nameError}
          >
            {(control) => (
              <Input
                name="organisation_name"
                autoComplete="organization"
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                {...control}
              />
            )}
          </Field>
          <p className="text-sm text-muted">{t('signup.step.plan')}</p>
          <FormError message={formError?.message} requestId={formError?.requestId} />
          <Button
            type="submit"
            variant={invitations.length > 0 ? 'secondary' : 'primary'}
            loading={busy === 'create'}
            disabled={disabled && busy !== 'create'}
          >
            {t('signup.step.submit')}
          </Button>
        </form>
      </section>
    </div>
  );
}

function SecondFree({
  refusal,
  busy,
  disabled,
  heading: Heading,
  error,
  notPaid,
  choice,
  onCheckout,
  onBack,
}: {
  choice: ReactNode;
  refusal: Refusal;
  busy: Busy;
  disabled: boolean;
  heading: 'h2' | 'h3';
  error: { message: string; requestId?: string } | null;
  notPaid: boolean;
  onCheckout: (plan: CardPlan) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // a new context after an action: screen readers announce it
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section aria-labelledby="step-second" className="flex flex-col gap-4">
      <Heading
        id="step-second"
        tabIndex={-1}
        ref={headingRef}
        className="text-lg font-semibold text-text outline-none"
      >
        {t('signup.second.title')}
      </Heading>
      <p className="text-base text-muted">
        {t('signup.second.description', { organisation: refusal.organisation })}
      </p>
      <p className="text-sm text-muted">{t('signup.second.invitations')}</p>
      {refusal.checkoutAvailable ? (
        <div className="flex flex-col gap-2">
          <p className="text-base font-semibold text-text">{t('signup.second.paid')}</p>
          <p className="text-sm text-muted">{t('signup.second.payNote')}</p>
          {choice}
          <div className="flex flex-wrap gap-2">
            {PAID.map((p) => (
              <Button
                key={p.key}
                variant="primary"
                loading={busy === p.key}
                disabled={disabled}
                onClick={() => onCheckout(p.key)}
              >
                {t('signup.second.choose', { name: p.name })}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {notPaid ? (
        <Banner tone="info">
          <span data-testid="signup-not-paid">{t('signup.second.notPaid')}</span>
        </Banner>
      ) : null}
      <FormError message={error?.message} requestId={error?.requestId} />
      <div>
        <Button variant="ghost" disabled={disabled} onClick={onBack}>
          {t('signup.second.back')}
        </Button>
      </div>
    </section>
  );
}
