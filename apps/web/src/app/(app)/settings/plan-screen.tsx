'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GST_RATE_BP, INR_AUTO_DEBIT_LIMIT_MINOR } from '@assettracker/schemas';
import { Check, CreditCard, Download, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { planWarningLines, UsageMeter } from '@/components/plan/plan-banner';
import {
  defaultMethod,
  needsMethodChoice,
  PaymentMethodChoice,
} from '@/components/plan/payment-method-choice';
import {
  chosenProvider,
  needsProviderChoice,
  PaymentProviderChoice,
  providerIdToSend,
  providerKey,
} from '@/components/plan/payment-provider-choice';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { SectionHeader } from '@/components/registry/section-header';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { type TranslationKey, useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { countryName } from '@/lib/country';
import { locationRefusalText, storageSize, uiErrorText } from '@/lib/error-text';
import { formatPrice } from '@/lib/money';
import {
  planApi,
  type BillingInterval,
  type CardPlan,
  type CardSubscription,
  type OrganisationPlan,
  type PaymentMethod,
  type PaymentProviderOption,
  type PlanInvoice,
  type PlanOffer,
} from '@/lib/plan/api';
import { hostedReturnOf, takeHostedStash } from '@/lib/plan/hosted-checkout';
import { PLAN_KEY, usePlan } from '@/lib/plan/queries';
import { CheckoutLoadError, openCheckout } from '@/lib/plan/razorpay-checkout';
import { confirmPaddle, PaddlePendingError } from '@/lib/plan/paddle-checkout';
import { BILLING_KEY, BillingDetailsCard } from './billing-details-card';
import { routes } from '@/lib/routes';

const CARD_PLANS: readonly string[] = ['starter', 'pro'];
/** The real providers (our prices, intervals, the provider's checkout, invoices); not the fake one or none. */
const ONLINE: readonly string[] = ['razorpay', 'cashfree', 'payu', 'paddle', 'stripe'];

/**
 * The payment provider before the payment page (0.8.0, ED-88): the choice where several are offered (the first
 * preselected), and the id to send.
 */
function useProviderChoice(providers: readonly PaymentProviderOption[] | undefined) {
  const [key, setKey] = useState<string | undefined>();
  const choose = needsProviderChoice(providers);
  const provider = chosenProvider(providers, key);
  return {
    choose,
    provider,
    key: provider ? providerKey(provider) : undefined,
    setKey,
    providerId: providerIdToSend(providers, provider),
  };
}

/**
 * Card or UPI AutoPay before the payment page (0.7.1): the choice where the provider allows both, and the method to
 * send. A card e-mandate needs the payer's mobile number from the billing details: without one, UPI AutoPay only.
 */
function useMethodChoice(methods: readonly PaymentMethod[] | undefined, phoneRequired = false) {
  const choose = needsMethodChoice(methods);
  const details = useQuery({
    queryKey: BILLING_KEY,
    queryFn: ({ signal }) => planApi.billingDetails(signal),
    retry: false,
    enabled: choose || phoneRequired,
  });
  const phoneOnFile = Boolean(details.data?.phone);
  /** 0.7.2: the provider needs the mobile number for every payment and none is on file (Billing details). */
  const phoneMissing = phoneRequired && details.isSuccess && !phoneOnFile;
  const [chosen, setChosen] = useState<PaymentMethod | undefined>();
  const method = !choose
    ? undefined
    : chosen === 'card' && !phoneOnFile
      ? 'upi'
      : (chosen ?? defaultMethod(methods, phoneOnFile));
  return { choose, method, setMethod: setChosen, phoneOnFile, phoneMissing };
}

/**
 * Settings > Plan and billing (M6-BILL-02, M6-BILL-05; ED-77): the plan in force, how it is paid, the
 * usage of each limit as a bar (active assets: retired, disposed and archived ones never count), the
 * warnings, the contract of an operator-managed plan, and what the plan includes. An invoiced plan says
 * "Your plan is managed by your account manager" and offers nothing to buy; otherwise the plans on offer.
 * With a payment provider (ED-79, ED-85) the offers show our prices (monthly or yearly, + GST), buying opens
 * the provider's checkout (the server's routing chooses it; the customer sees one button) and the API verifies
 * the payment; a plan paid by card shows its subscription (the renewal with its amount, the saved payment
 * method, a renewal in progress, "Approve your renewal" above the automatic-debit limit, a failed payment with
 * Pay now, Cancel subscription), our GST invoices with their PDFs, and the billing details of the invoices.
 * The fake provider (development and tests) keeps the placeholder checkout that changes the plan at once.
 * Organisation-wide Administrators only (`organisation:manage`).
 */
export function PlanScreen() {
  const { t } = useI18n();
  const plan = usePlan();
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('plan.title')} description={t('plan.description')} section="plan" />
      {plan.isLoading ? (
        <div role="status" className="flex max-w-3xl flex-col gap-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-40 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : plan.data ? (
        <PlanDetails plan={plan.data} />
      ) : (
        <Banner
          tone="danger"
          action={<Button onClick={() => void plan.refetch()}>{t('common.retry')}</Button>}
        >
          {t('plan.loadFailed')}
        </Banner>
      )}
    </div>
  );
}

function PlanDetails({ plan }: { plan: OrganisationPlan }) {
  return (
    // one content width for the whole page, the width of the Change plan grid (founder 2026-12-10)
    <div className="flex w-full max-w-5xl min-w-0 flex-col gap-4" data-testid="plan-page">
      <HostedReturn />
      <LocationNotices plan={plan} />
      <SummaryCard plan={plan} />
      <UsageCard plan={plan} />
      {plan.managed_by_account_manager ? null : <BillingDetailsCard />}
      {plan.managed_by_account_manager ? null : <Offers plan={plan} />}
    </div>
  );
}

/**
 * 0.8.3 (ED-88 amendment): a checkout refused for the customer's location in the last 7 days (refunded in full: the
 * card was issued in India, or the billing details or the connection say India, and the plan is not in INR), and a
 * subscription whose saved Indian card is never charged in its currency. Each says why and what to do.
 */
function LocationNotices({ plan }: { plan: OrganisationPlan }) {
  const { t } = useI18n();
  const refusal = plan.location_refusal;
  const sub = plan.subscription;
  return (
    <>
      {refusal ? (
        <div data-testid="plan-location-refusal" data-reason={refusal.reason}>
          <Banner tone="danger" title={t('plan.location.refusedTitle')}>
            {locationRefusalText(t, refusal.reason)}
          </Banner>
        </div>
      ) : null}
      {sub?.location_action === 'card_issued_in_india' ? (
        <div data-testid="plan-location-renewal">
          <Banner tone="warning">
            {t('plan.location.renewalCard', { currency: sub.currency })}
          </Banner>
        </div>
      ) : null}
    </>
  );
}

/**
 * The way back from a hosted checkout (PayU, ED-85 phase 2): the API verified PayU's answer and sent the browser
 * here with `?checkout=<id>&result=paid|pending|failed`. Nothing in the address is trusted: a `paid` is confirmed
 * through the API with the session (the plan as it is now), the address is cleaned at once (a reload asks nothing
 * again), `pending` says the bank has not confirmed yet (the provider's webhook completes it), `failed` that
 * nothing changed.
 */
function HostedReturn() {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const started = useRef(false);
  const [notice, setNotice] = useState<{
    tone: 'info' | 'danger';
    text: string;
    requestId?: string | undefined;
  } | null>(null);

  useEffect(() => {
    if (started.current) return;
    const back = hostedReturnOf(window.location.search);
    if (!back) return;
    started.current = true;
    const stash = takeHostedStash(back.checkoutId);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    // the answer is shown once the effect has run (never a state change inside it)
    void Promise.resolve(back.result).then((result) => {
      if (result === 'failed') {
        setNotice({ tone: 'danger', text: t('plan.checkout.returnFailed') });
        return;
      }
      if (result === 'pending') {
        setNotice({ tone: 'info', text: t('plan.checkout.returnPending') });
        return;
      }
      return confirmed();
    });
    const confirmed = () =>
      planApi
        .confirm({ checkout_id: back.checkoutId })
        .then((next) => {
          client.setQueryData(PLAN_KEY, next);
          void client.invalidateQueries({ queryKey: INVOICES_KEY });
          toast({
            variant: 'success',
            title:
              stash?.purpose === 'renewal'
                ? t('plan.subscription.renewed')
                : t('plan.changed', { name: next.plan.name }),
          });
        })
        .catch((err: unknown) => {
          const ui = getApi().toUiError(err);
          setNotice({
            tone: 'danger',
            text: `${t('plan.checkout.returnUnconfirmed')} ${uiErrorText(t, ui)}`,
            requestId: ui.requestId,
          });
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the way back
  }, []);

  if (!notice) return null;
  return (
    <div data-testid="plan-hosted-return" data-result={notice.tone}>
      {notice.tone === 'danger' ? (
        <FormError
          message={notice.text}
          {...(notice.requestId ? { requestId: notice.requestId } : {})}
        />
      ) : (
        <Banner tone="info">{notice.text}</Banner>
      )}
    </div>
  );
}

const STATE_TONE: Record<CardSubscription['payment_state'], NonNullable<BadgeProps['tone']>> = {
  paid: 'success',
  payment_failed: 'danger',
  cancelled: 'neutral',
  approval_required: 'warning',
};

/** AUDIT B.102: what happened to a renewal debit under way when the subscription was cancelled (unknown values: nothing). */
const RENEWAL_DEBIT_TEXT: Readonly<Record<string, TranslationKey | undefined>> = {
  stopped: 'plan.subscription.renewalDebitStopped',
  refund_when_debited: 'plan.subscription.renewalDebitRefund',
  refunded: 'plan.subscription.renewalDebitRefunded',
};

/** Warnings that belong to a meter of the usage card; the rest are said in the summary. */
const METER_WARNINGS: readonly string[] = [
  'assets_near_limit',
  'assets_at_limit',
  'assets_over_limit',
  'users_near_limit',
  'users_at_limit',
  'licenses_near_limit',
  'licenses_at_limit',
  'storage_near_limit',
  'storage_at_limit',
  'storage_over_limit',
  'audit_retention_reducing',
];

/**
 * The summary of the plan (founder 2026-12-10: one card instead of three): the plan, how it is paid, the price
 * and period of a card subscription, when it renews or ends, whether the last payment went through (and the way
 * out of a failed one), Cancel subscription and the invoices on the right; for an invoiced plan "Managed by your
 * account manager" and the contract dates.
 */
function SummaryCard({ plan }: { plan: OrganisationPlan }) {
  const { t, formatNumber, formatDate, locale } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [invoicesOpen, setInvoicesOpen] = useState(false);
  const sub = plan.subscription;
  const failed = sub?.payment_state === 'payment_failed';
  const approval = sub?.payment_state === 'approval_required';
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [payRequestId, setPayRequestId] = useState<string | undefined>();
  // ED-88: the subscription's own provider first, or another one offered for its currency
  const renewalProvider = useProviderChoice(
    sub?.approval_required ? sub.payment_providers : undefined,
  );
  const renewalMethod = useMethodChoice(
    sub?.approval_required ? (renewalProvider.provider?.methods ?? sub.payment_methods) : undefined,
  );
  const methodChoice =
    renewalProvider.choose || renewalMethod.choose ? (
      <div className="mt-2 flex flex-col gap-3">
        {renewalProvider.choose && sub ? (
          <PaymentProviderChoice
            providers={sub.payment_providers}
            value={renewalProvider.key}
            onChange={renewalProvider.setKey}
            disabled={paying}
          />
        ) : null}
        {renewalMethod.choose ? (
          <PaymentMethodChoice
            value={renewalMethod.method}
            onChange={renewalMethod.setMethod}
            phone={{ kind: 'billing', onFile: renewalMethod.phoneOnFile }}
            disabled={paying}
          />
        ) : null}
      </div>
    ) : null;
  // a failed payment is told once, here with its link to fix it; meter warnings sit in their meters
  const warnings = planWarningLines(plan, t, formatNumber, formatDate, locale).filter(
    (w) => !METER_WARNINGS.includes(w.key) && !(failed && w.key === 'in_grace'),
  );
  const offer = sub ? plan.offers.find((o) => o.key === sub.plan) : undefined;
  const name = offer?.name ?? plan.plan.name;
  const price = sub ? offer?.prices?.[sub.interval] : null;
  const ends = sub ? sub.cancel_at_period_end || sub.payment_state === 'cancelled' : false;
  const grace = sub?.grace_ends_on ?? plan.contract?.grace_ends_on;
  const canCancel = sub ? sub.payment_state !== 'cancelled' && !sub.cancel_at_period_end : false;
  const invoiced = plan.managed_by_account_manager;
  // ED-85: our GST invoices, for a plan paid online
  const showInvoices = !invoiced && (sub !== null || ONLINE.includes(plan.payment_provider));
  const gst = (currency: string | undefined) =>
    currency === 'INR' ? (
      <span
        className="ms-1 text-sm font-normal whitespace-nowrap text-muted"
        data-testid="plan-price-gst"
      >
        {t('plan.offer.plusGst')}
      </span>
    ) : null;

  /** "Approve your renewal" and "Pay now": the provider's checkout, or paid at once (the fake provider). */
  const payRenewal = async () => {
    setPaying(true);
    setPayError(null);
    setPayRequestId(undefined);
    try {
      const answer = await planApi.approveRenewal(renewalMethod.method, renewalProvider.providerId);
      let next = answer;
      if (answer.checkout) {
        const outcome = await openCheckout(answer.checkout, { purpose: 'renewal' });
        if (outcome.status === 'dismissed') {
          setPayError(t('plan.checkout.dismissed'));
          return;
        }
        next = await planApi.confirm(outcome.payment);
      }
      client.setQueryData(PLAN_KEY, next);
      void client.invalidateQueries({ queryKey: INVOICES_KEY });
      toast({ variant: 'success', title: t('plan.subscription.renewed') });
    } catch (err) {
      if (err instanceof CheckoutLoadError) {
        setPayError(t('plan.checkout.loadFailed'));
      } else {
        const ui = getApi().toUiError(err);
        setPayError(`${t('plan.subscription.renewFailed')} ${uiErrorText(t, ui)}`);
        setPayRequestId(ui.requestId);
        // 0.8.3: refused for the location and refunded: the plan as it is now
        if (ui.code === 'payment-location-mismatch')
          void client.invalidateQueries({ queryKey: PLAN_KEY });
      }
    } finally {
      setPaying(false);
    }
  };
  const badge =
    plan.payment === 'none' && plan.plan.key === 'free'
      ? t('plan.paidBy.free')
      : t(`plan.paidBy.${plan.payment}`);
  const contract = plan.contract;
  const contractLine =
    contract && !sub
      ? contract.start && contract.end
        ? t('plan.summary.contract', {
            start: formatDate(contract.start),
            end: formatDate(contract.end),
          })
        : contract.end
          ? t('plan.summary.contractTo', { end: formatDate(contract.end) })
          : contract.start
            ? t('plan.summary.contractFrom', { start: formatDate(contract.start) })
            : null
      : null;
  return (
    <section
      aria-labelledby="plan-current"
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-4"
      data-testid="plan-current"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm text-muted">{t('plan.current')}</span>
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="plan-current" className="text-xl font-semibold text-text">
              {t('plan.planName', { name: plan.plan.name })}
            </h3>
            <Badge
              tone={invoiced ? 'info' : plan.payment === 'card' ? 'primary' : 'neutral'}
              icon={CreditCard}
            >
              {badge}
            </Badge>
            {sub ? (
              <Badge tone={STATE_TONE[sub.payment_state]} data-testid="plan-subscription-state">
                {t(`plan.subscription.state.${sub.payment_state}`)}
              </Badge>
            ) : null}
          </div>
          {sub ? (
            <div className="flex flex-col gap-0.5" data-testid="plan-subscription">
              <p className="text-lg font-medium text-text">
                <span data-testid="plan-subscription-price">
                  {price
                    ? t(sub.interval === 'yearly' ? 'plan.offer.perYear' : 'plan.offer.perMonth', {
                        amount: formatPrice(price.amount, price.currency, locale),
                      })
                    : t('plan.subscription.summary', {
                        plan: name,
                        interval: t(`plan.interval.${sub.interval}Lower`),
                      })}
                </span>
                {price ? gst(price.currency) : null}
              </p>
              {/* after a failed payment the banner below says until when the plan works */}
              {sub.current_period_end && !failed ? (
                <p className="text-base text-text" data-testid="plan-subscription-period">
                  {ends
                    ? t('plan.subscription.endsOn', { date: formatDate(sub.current_period_end) })
                    : sub.renewal_amount
                      ? t(
                          // 0.8.2: "incl. GST" only for a renewal in INR (another currency pays no GST)
                          sub.currency === 'INR'
                            ? 'plan.subscription.renewsOnAmount'
                            : 'plan.subscription.renewsOnAmountNoTax',
                          {
                            date: formatDate(sub.renews_on ?? sub.current_period_end),
                            amount: formatPrice(sub.renewal_amount, sub.currency, locale),
                          },
                        )
                      : t('plan.subscription.renewsOn', {
                          date: formatDate(sub.renews_on ?? sub.current_period_end),
                        })}
                </p>
              ) : null}
              {sub.payment_method && sub.payment_state !== 'cancelled' ? (
                <p className="text-sm text-muted" data-testid="plan-payment-method">
                  {t('plan.subscription.paidWith', { method: sub.payment_method })}
                </p>
              ) : null}
              {sub.renewal_in_progress && !sub.renewal_debit ? (
                <p className="text-sm text-text" data-testid="plan-renewal-in-progress">
                  {t('plan.subscription.renewalInProgress')}
                </p>
              ) : null}
              {sub.renewal_debit && RENEWAL_DEBIT_TEXT[sub.renewal_debit] ? (
                <p className="text-sm text-text" data-testid="plan-renewal-debit">
                  {t(RENEWAL_DEBIT_TEXT[sub.renewal_debit]!)}
                </p>
              ) : null}
              {sub.cancel_at_period_end && sub.payment_state !== 'cancelled' ? (
                <p className="text-sm text-muted">{t('plan.subscription.cancelRequested')}</p>
              ) : null}
              {sub.merchant_of_record === 'paddle' ? (
                // ED-89: Paddle sells the plan outside India: it renews it and issues the invoices with the local tax
                <p className="text-sm text-muted" data-testid="plan-merchant-of-record">
                  {t('plan.subscription.paddle')}
                </p>
              ) : sub.renewed_by === 'stripe' ? (
                // ED-99: Stripe renews the plan; we are the seller, so every payment has OUR invoice below
                <p className="text-sm text-muted" data-testid="plan-renewed-by">
                  {t('plan.subscription.stripe')}
                </p>
              ) : null}
            </div>
          ) : invoiced ? (
            <p className="flex flex-col text-base text-text" data-testid="plan-managed">
              <span>{t('plan.managed')}</span>
              <span className="text-sm text-muted">{t('plan.managedHint')}</span>
            </p>
          ) : plan.plan.key === 'free' ? (
            <p className="text-base text-muted">{t('plan.summary.freePrice')}</p>
          ) : null}
          {contractLine ? (
            <p className="text-base text-text" data-testid="plan-contract">
              {contractLine}
              {contract?.grace_ends_on ? (
                <span className="block text-sm text-muted">
                  {t('plan.graceEnds', { date: formatDate(contract.grace_ends_on) })}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
        {canCancel || showInvoices ? (
          <div className="flex shrink-0 flex-wrap gap-2 md:justify-end">
            {showInvoices ? (
              <Button
                variant="secondary"
                aria-expanded={invoicesOpen}
                aria-controls="plan-invoices"
                onClick={() => setInvoicesOpen((v) => !v)}
              >
                {t(invoicesOpen ? 'plan.invoices.hide' : 'plan.invoices.show')}
              </Button>
            ) : null}
            {canCancel ? (
              <Button variant="ghost" onClick={() => setConfirming(true)}>
                {t('plan.subscription.cancel')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {approval && sub ? (
        <div data-testid="plan-approve-renewal">
          <Banner tone="warning" title={t('plan.subscription.approveTitle')}>
            <p>
              {sub.renewal_amount && sub.renews_on
                ? t('plan.subscription.approveText', {
                    amount: formatPrice(sub.renewal_amount, sub.currency, locale),
                    date: formatDate(sub.renews_on),
                    limit: formatPrice(INR_AUTO_DEBIT_LIMIT_MINOR, 'INR', locale),
                  })
                : t('plan.subscription.approveTextNoDate')}
            </p>
            {methodChoice}
            {/* below the sentence, not beside it: a phone keeps the sentence readable */}
            <Button
              variant="primary"
              className="mt-2"
              loading={paying}
              onClick={() => void payRenewal()}
            >
              {t('plan.subscription.approve')}
            </Button>
          </Banner>
        </div>
      ) : null}
      {failed && sub ? (
        <div data-testid="plan-payment-failed">
          <Banner tone="danger">
            <p>
              {grace
                ? t('plan.subscription.failed', { date: formatDate(grace) })
                : t('plan.subscription.failedNoDate')}
            </p>
            {sub.approval_required ? (
              <>
                {methodChoice}
                <Button
                  variant="primary"
                  className="mt-2"
                  loading={paying}
                  onClick={() => void payRenewal()}
                >
                  {t('plan.subscription.payNow')}
                </Button>
              </>
            ) : sub.update_payment_url ? (
              // ED-89: Paddle retries the renewal itself; the customer updates the card on Paddle's page
              <a
                href={sub.update_payment_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-on"
                data-testid="plan-update-payment"
              >
                {t('plan.subscription.updatePayment')}
              </a>
            ) : null}
          </Banner>
        </div>
      ) : null}
      <FormError message={payError} requestId={payRequestId} />
      {warnings.map((w) => (
        <Banner key={w.key} tone={w.tone === 'danger' ? 'danger' : w.tone}>
          {w.text}
        </Banner>
      ))}
      {showInvoices && invoicesOpen ? (
        <div
          id="plan-invoices"
          className="flex min-w-0 flex-col gap-2 border-t border-border pt-3"
          data-testid="plan-invoices"
        >
          <h4 className="text-base font-semibold text-text">{t('plan.invoices.title')}</h4>
          <p className="text-sm text-muted">{t('plan.invoices.description')}</p>
          <InvoiceList />
        </div>
      ) : null}
      {sub ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t('plan.subscription.cancelTitle')}
          description={
            sub.current_period_end
              ? t('plan.subscription.cancelDescription', {
                  plan: name,
                  date: formatDate(sub.current_period_end),
                })
              : t('plan.subscription.cancelDescriptionNoDate', { plan: name })
          }
          confirmLabel={t('plan.subscription.cancelConfirm')}
          destructive
          onConfirm={async () => {
            const next = await planApi.cancelSubscription();
            client.setQueryData(PLAN_KEY, next);
            toast({ variant: 'success', title: t('plan.subscription.cancelled') });
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * What the organisation uses of its plan (founder 2026-12-10: one card, the meters side by side on a wide
 * screen): active assets, the stored files (ED-81), software licences and users, each with its own warning; the
 * API rate as small text; the audit log retention of the plan and a reduction announced (ED-81).
 */
function UsageCard({ plan }: { plan: OrganisationPlan }) {
  const { t, formatNumber, formatDate, locale } = useI18n();
  const lines = planWarningLines(plan, t, formatNumber, formatDate, locale);
  const warningOf = (prefix: string) => {
    const line = lines.find((w) => w.key.startsWith(prefix) && METER_WARNINGS.includes(w.key));
    return line ? { tone: line.tone, text: line.text } : null;
  };
  const retention = plan.audit_retention;
  const storageLimit = plan.limits.storage_bytes ?? null;
  return (
    <section
      aria-labelledby="plan-usage"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
      data-testid="plan-usage"
    >
      <h3 id="plan-usage" className="text-base font-semibold text-text">
        {t('plan.usage')}
      </h3>
      {plan.usage ? (
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <UsageMeter
            label={t('plan.meters.assets')}
            hint={t('plan.meters.assetsHint')}
            used={plan.usage.active_assets}
            limit={plan.limits.assets}
            testId="plan-meter-assets"
            warning={warningOf('assets_')}
          />
          <UsageMeter
            label={t('plan.meters.storage')}
            hint={t('plan.meters.storageHint')}
            used={plan.usage.storage_bytes ?? 0}
            limit={storageLimit}
            format={(bytes) => storageSize(bytes, locale)}
            testId="plan-meter-storage"
            warning={warningOf('storage_')}
            extra={
              plan.warnings.includes('storage_over_limit') ? (
                <Link
                  href={routes.settings('data-export')}
                  className="text-sm font-medium text-primary-text underline underline-offset-4"
                  data-testid="plan-storage-data-export"
                >
                  {t('plan.banner.dataExport')}
                </Link>
              ) : null
            }
          />
          <UsageMeter
            label={t('plan.meters.licenses')}
            hint={t('plan.meters.licensesHint')}
            used={plan.usage.licenses}
            limit={plan.limits.licenses}
            testId="plan-meter-licenses"
            warning={warningOf('licenses_')}
          />
          <UsageMeter
            label={t('plan.meters.users')}
            hint={t('plan.meters.usersHint')}
            used={plan.usage.users}
            limit={plan.limits.users}
            testId="plan-meter-users"
            warning={warningOf('users_')}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1 border-t border-border pt-3 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-4">
        {retention ? (
          <p className="text-base text-text" data-testid="plan-retention">
            {t('plan.retention.kept', { count: retention.max_months })}
          </p>
        ) : null}
        <p className="text-sm text-muted" data-testid="plan-api-rate">
          {plan.api_requests_per_minute === null
            ? t('plan.apiRateUnlimited')
            : t('plan.apiRate', { count: formatNumber(plan.api_requests_per_minute) })}
        </p>
      </div>
      {retention?.pending ? (
        <div data-testid="plan-retention-pending">
          <Banner
            tone="info"
            action={
              <Link
                href="/settings/audit-log"
                className="text-sm font-medium text-primary-text underline underline-offset-4"
              >
                {t('plan.retention.settings')}
              </Link>
            }
          >
            {t('plan.retention.pending', {
              date: formatDate(retention.pending.purge_from),
              count: retention.pending.months,
            })}
          </Banner>
        </div>
      ) : null}
    </section>
  );
}

const INVOICES_KEY = [...PLAN_KEY, 'invoices'] as const;

/** Our GST invoices and credit notes (ED-85): number, date, what for, taxable, GST, total, and the PDF. */
function InvoiceList() {
  const { t, formatDate, locale } = useI18n();
  const { toast } = useToast();
  const [downloading, setDownloading] = useState<string | null>(null);
  const invoices = useQuery({
    queryKey: INVOICES_KEY,
    queryFn: ({ signal }) => planApi.invoices(signal),
    retry: false,
  });
  if (invoices.isPending) {
    return (
      <div role="status" className="flex flex-col gap-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <span className="sr-only">{t('plan.invoices.loading')}</span>
      </div>
    );
  }
  if (invoices.isError) {
    const ui = getApi().toUiError(invoices.error);
    return (
      <Banner
        tone="danger"
        action={<Button onClick={() => void invoices.refetch()}>{t('common.retry')}</Button>}
      >
        {t('plan.invoices.loadFailed')}
        {ui.detail ? <span className="block text-sm">{ui.detail}</span> : null}
      </Banner>
    );
  }
  if (invoices.data.length === 0) {
    return (
      <p className="text-base text-muted" data-testid="plan-invoices-empty">
        {t('plan.invoices.empty')}
      </p>
    );
  }
  const money = (amount: number, currency: string, credit: boolean) =>
    `${credit ? '-' : ''}${formatPrice(amount, currency, locale)}`;
  const download = async (invoice: PlanInvoice) => {
    setDownloading(invoice.id);
    try {
      await planApi.downloadInvoice(invoice);
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('plan.invoices.downloadFailed'),
        requestId: ui.requestId,
      });
    } finally {
      setDownloading(null);
    }
  };
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-start text-base" aria-label={t('plan.invoices.tableLabel')}>
        <thead>
          <tr className="border-b border-border text-sm text-muted">
            <th scope="col" className="py-2 pe-3 font-medium">
              {t('plan.invoices.columns.number')}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t('plan.invoices.columns.date')}
            </th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">
              {t('plan.invoices.columns.taxable')}
            </th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">
              {t('plan.invoices.columns.tax')}
            </th>
            <th scope="col" className="py-2 pe-3 text-end font-medium">
              {t('plan.invoices.columns.total')}
            </th>
            <th scope="col" className="py-2 font-medium">
              <span className="sr-only">{t('plan.invoices.columns.invoice')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.data.map((invoice) => {
            const credit = invoice.kind === 'credit_note';
            // CGST and SGST on two lines: the table stays narrow enough for a laptop
            const tax =
              invoice.cgst + invoice.sgst > 0
                ? [
                    t('plan.invoices.cgst', {
                      amount: formatPrice(invoice.cgst, invoice.currency, locale),
                    }),
                    t('plan.invoices.sgst', {
                      amount: formatPrice(invoice.sgst, invoice.currency, locale),
                    }),
                  ]
                : invoice.igst > 0
                  ? [
                      t('plan.invoices.igst', {
                        amount: formatPrice(invoice.igst, invoice.currency, locale),
                      }),
                    ]
                  : invoice.issuer === 'paddle'
                    ? // ED-89: the tax is Paddle's, on its own invoice
                      [
                        t('plan.invoices.paddleTax', {
                          amount: formatPrice(
                            Math.max(0, invoice.amount - invoice.amount_taxable),
                            invoice.currency,
                            locale,
                          ),
                        }),
                      ]
                    : [t('plan.invoices.noTax')];
            // ED-99: the tax of the customer's country Stripe Tax added, on top of our invoice's total
            if (invoice.foreign_tax) {
              tax.push(
                t('plan.invoices.foreignTax', {
                  label: invoice.foreign_tax.label,
                  amount: formatPrice(invoice.foreign_tax.amount, invoice.currency, locale),
                }),
              );
            }
            return (
              <tr
                key={invoice.id}
                className="border-b border-border align-top last:border-0"
                data-testid="plan-invoice"
              >
                <td className="min-w-48 py-2 pe-3">
                  {/* the number, what it is for below it (a narrow table fits a laptop) */}
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-tag text-sm">{invoice.number}</span>
                    {credit ? <Badge tone="info">{t('plan.invoices.creditNote')}</Badge> : null}
                    {invoice.issuer === 'paddle' ? (
                      <Badge tone="neutral" data-testid="plan-invoice-issuer">
                        {t('plan.invoices.byPaddle')}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="block text-sm text-muted">{invoice.description}</span>
                </td>
                <td className="py-2 pe-3 whitespace-nowrap">{formatDate(invoice.issued_on)}</td>
                <td className="py-2 pe-3 text-end whitespace-nowrap tabular-nums">
                  {money(invoice.amount_taxable, invoice.currency, credit)}
                </td>
                <td className="py-2 pe-3 text-end text-sm whitespace-nowrap text-muted tabular-nums">
                  {tax.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </td>
                <td className="py-2 pe-3 text-end font-medium whitespace-nowrap tabular-nums">
                  {money(invoice.amount, invoice.currency, credit)}
                </td>
                <td className="py-2 text-end">
                  <Button
                    size="sm"
                    variant="link"
                    loading={downloading === invoice.id}
                    aria-label={t('plan.invoices.pdfLabel', { number: invoice.number })}
                    onClick={() => void download(invoice)}
                  >
                    <Download aria-hidden className="size-4" />
                    {t('plan.invoices.pdf')}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The intervals an offer has a Razorpay price for (ED-79); none: it cannot be bought yet. */
function pricedIntervals(offer: PlanOffer): BillingInterval[] {
  const out: BillingInterval[] = [];
  if (offer.prices?.monthly) out.push('monthly');
  if (offer.prices?.yearly) out.push('yearly');
  return out;
}

/**
 * The plans on offer: the placeholder checkout of the fake provider, Razorpay Checkout (ED-79), or
 * "Contact us" (Enterprise).
 */
function Offers({ plan }: { plan: OrganisationPlan }) {
  const { t, formatNumber, locale } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // a real provider (Razorpay, PayU): our prices, intervals and the provider's checkout; 0.8.2: the prices also when
  // no provider takes the payer's currency yet (shown, not bought)
  const razorpay = ONLINE.includes(plan.payment_provider) || plan.no_payment_option === true;
  const sub = plan.subscription;
  const offers = plan.offers;
  const bothIntervals = razorpay && offers.some((o) => pricedIntervals(o).length === 2);
  const [interval, setBillingInterval] = useState<BillingInterval>(sub?.interval ?? 'monthly');
  // ED-88: the provider the customer pays with (the first preselected); its methods and mobile-number need follow
  const providers = plan.checkout_available ? plan.payment_providers : undefined;
  const providerChoice = useProviderChoice(providers);
  const payment = useMethodChoice(
    plan.checkout_available
      ? (providerChoice.provider?.methods ?? plan.payment_methods)
      : undefined,
    plan.checkout_available &&
      (providerChoice.provider?.phone_required ?? plan.phone_required) === true,
  );

  const choose = async (offer: PlanOffer, wanted?: BillingInterval) => {
    if (!CARD_PLANS.includes(offer.key)) return;
    setBusy(`${offer.key}:${wanted ?? ''}`);
    setError(null);
    setLoadFailed(false);
    setDismissed(false);
    try {
      const answer = await planApi.checkout(
        offer.key as CardPlan,
        wanted,
        payment.method || providerChoice.providerId
          ? {
              ...(payment.method ? { method: payment.method } : {}),
              ...(providerChoice.providerId ? { providerId: providerChoice.providerId } : {}),
            }
          : undefined,
      );
      let next = answer;
      if (answer.checkout) {
        // Razorpay: the plan changes only once the API has verified the payment
        const outcome = await openCheckout(answer.checkout);
        if (outcome.status === 'dismissed') {
          setDismissed(true);
          return;
        }
        // ED-89: Paddle may still be finishing its transaction when its overlay says completed: asked again
        next =
          answer.checkout.provider === 'paddle'
            ? await confirmPaddle((p) => planApi.confirm(p), outcome.payment)
            : await planApi.confirm(outcome.payment);
      }
      client.setQueryData(PLAN_KEY, next);
      void client.invalidateQueries({ queryKey: INVOICES_KEY });
      toast({ variant: 'success', title: t('plan.changed', { name: next.plan.name }) });
    } catch (err) {
      if (err instanceof CheckoutLoadError) setLoadFailed(true);
      else if (err instanceof PaddlePendingError) {
        // paid at Paddle, not confirmed yet: Paddle's webhook changes the plan
        toast({ variant: 'info', title: t('plan.checkout.paddlePending') });
        void client.invalidateQueries({ queryKey: PLAN_KEY });
      } else {
        const ui = getApi().toUiError(err);
        setError(ui);
        // 0.8.3: refused for the location and refunded: the page's banner says why and what to do
        if (ui.code === 'payment-location-mismatch')
          void client.invalidateQueries({ queryKey: PLAN_KEY });
      }
    } finally {
      setBusy(null);
    }
  };

  const currentRank = offers.findIndex((o) => o.key === plan.plan.key);
  return (
    <section
      aria-labelledby="plan-upgrade"
      className="flex flex-col gap-3"
      data-testid="plan-offers"
    >
      <div>
        <h3 id="plan-upgrade" className="text-base font-semibold text-text">
          {t('plan.upgrade')}
        </h3>
        <p className="text-base text-muted">{t('plan.upgradeDescription')}</p>
      </div>
      {razorpay || plan.no_payment_option ? <CurrencyReason plan={plan} /> : null}
      {plan.checkout_available && plan.checkout_placeholder ? (
        <Banner tone="info">{t('plan.placeholder')}</Banner>
      ) : null}
      {plan.no_payment_option && plan.currency ? (
        <Banner tone="info">
          <span data-testid="plan-no-payment-option">
            {t('plan.currency.noPaymentOption', { currency: plan.currency })}
          </span>
        </Banner>
      ) : !plan.checkout_available ? (
        <Banner tone="info">{t('plan.checkoutUnavailable')}</Banner>
      ) : null}
      {razorpay && plan.checkout_available ? <TaxNote plan={plan} /> : null}
      {razorpay && sub && sub.payment_state !== 'cancelled' && plan.checkout_available ? (
        <p className="text-sm text-muted" data-testid="plan-change-note">
          {t(
            sub?.merchant_of_record === 'paddle'
              ? 'plan.changeNotePaddle'
              : sub?.renewed_by === 'stripe'
                ? 'plan.changeNoteStripe'
                : 'plan.changeNote',
          )}
        </p>
      ) : null}
      {bothIntervals && plan.checkout_available ? (
        <fieldset className="flex flex-wrap items-center gap-3" data-testid="plan-interval">
          <legend className="sr-only">{t('plan.interval.label')}</legend>
          <span aria-hidden className="text-sm text-muted">
            {t('plan.interval.label')}
          </span>
          <div className="inline-flex rounded-md border border-border-strong bg-surface p-0.5">
            {(['monthly', 'yearly'] as const).map((value) => (
              <label
                key={value}
                className={cn(
                  'cursor-pointer rounded-sm px-3 py-1 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus',
                  interval === value ? 'bg-primary text-primary-on' : 'text-text hover:bg-sunken',
                )}
              >
                <input
                  type="radio"
                  name="plan-interval"
                  value={value}
                  checked={interval === value}
                  onChange={() => setBillingInterval(value)}
                  className="sr-only"
                />
                {t(`plan.interval.${value}`)}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {providerChoice.choose && providers ? (
        <PaymentProviderChoice
          providers={providers}
          value={providerChoice.key}
          onChange={providerChoice.setKey}
          disabled={busy !== null}
        />
      ) : null}
      {payment.choose ? (
        <PaymentMethodChoice
          value={payment.method}
          onChange={payment.setMethod}
          phone={{ kind: 'billing', onFile: payment.phoneOnFile }}
          disabled={busy !== null}
        />
      ) : null}
      {payment.phoneMissing ? (
        <Banner tone="info">
          <span data-testid="plan-phone-needed">{t('plan.method.phoneNeededAlways')}</span>
        </Banner>
      ) : null}
      {dismissed ? (
        <Banner tone="info">
          <span data-testid="plan-checkout-dismissed">{t('plan.checkout.dismissed')}</span>
        </Banner>
      ) : null}
      <FormError message={loadFailed ? t('plan.checkout.loadFailed') : null} />
      <FormError
        message={error ? `${t('plan.changeFailed')} ${uiErrorText(t, error)}` : null}
        requestId={error?.requestId}
      />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {offers.map((offer, rank) => {
          const current = offer.key === plan.plan.key;
          const bigger = rank > currentRank;
          const over = current || bigger ? [] : overLimits(offer, plan.usage);
          const priced = razorpay ? pricedIntervals(offer) : [];
          // Razorpay: an offer is bought for the chosen interval, or the one it has a price for
          const buyInterval = priced.includes(interval) ? interval : priced[0];
          const unpriced = razorpay && CARD_PLANS.includes(offer.key) && priced.length === 0;
          const canBuy = offer.checkout && plan.checkout_available && !unpriced;
          // the current card plan can still switch how often it is paid (a new subscription)
          const otherInterval =
            current && razorpay && sub && sub.payment_state !== 'cancelled' && canBuy
              ? priced.find((i) => i !== sub.interval && i === interval)
              : undefined;
          const overId = `plan-offer-${offer.key}-over`;
          const price = razorpay && buyInterval ? offer.prices?.[buyInterval] : null;
          return (
            <li
              key={offer.key}
              className={cn(
                'flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-4',
                current ? 'border-primary ring-2 ring-primary' : 'border-border',
              )}
              data-testid={`plan-offer-${offer.key}`}
              data-current={current ? 'true' : undefined}
              aria-current={current ? 'true' : undefined}
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-lg font-semibold text-text">{offer.name}</h4>
                  {current ? <Badge tone="primary">{t('plan.yourPlan')}</Badge> : null}
                </div>
                {price ? (
                  <div className="flex flex-col">
                    <p className="flex flex-wrap items-baseline gap-x-1 text-base font-medium text-text">
                      <span className="whitespace-nowrap" data-testid="plan-offer-price">
                        {t(
                          buyInterval === 'yearly' ? 'plan.offer.perYear' : 'plan.offer.perMonth',
                          { amount: formatPrice(price.amount, price.currency, locale) },
                        )}
                      </span>
                      {price.currency === 'INR' ? (
                        <span className="text-sm font-normal whitespace-nowrap text-muted">
                          {t('plan.offer.plusGst')}
                        </span>
                      ) : null}
                    </p>
                    {buyInterval === 'yearly' ? (
                      <p className="text-sm text-muted" data-testid="plan-offer-monthly">
                        {t('plan.offer.perMonthEquivalent', {
                          amount: formatPrice(
                            Math.round(price.amount / 12),
                            price.currency,
                            locale,
                          ),
                        })}
                      </p>
                    ) : null}
                  </div>
                ) : unpriced ? (
                  <p className="text-sm text-muted" data-testid="plan-offer-price">
                    {plan.currency
                      ? t('plan.offer.notInCurrency', { currency: plan.currency })
                      : t('plan.offer.pricesNotSet')}
                  </p>
                ) : offer.price ? (
                  <p className="text-base font-medium text-text" data-testid="plan-offer-price">
                    {offer.price}
                  </p>
                ) : (
                  <p className="text-sm text-muted" data-testid="plan-offer-price">
                    {/* no price is set yet (F-23): Free costs nothing and Enterprise is always quoted */}
                    {offer.key === 'free'
                      ? t('plan.offer.priceFree')
                      : offer.by_agreement
                        ? t('plan.offer.priceOnRequest')
                        : t('plan.offer.priceSoon')}
                  </p>
                )}
              </div>
              <ul
                aria-label={t('plan.offer.includesLabel', { name: offer.name })}
                className="flex flex-col gap-1.5"
                data-testid={`plan-offer-${offer.key}-features`}
              >
                {offerFeatures(offer, t, formatNumber, locale).map((line) => (
                  <li key={line} className="flex items-start gap-2 text-sm text-text">
                    <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                    {line}
                  </li>
                ))}
              </ul>
              <div className="mt-auto flex flex-col gap-2 pt-2">
                {over.length > 0 ? (
                  <div
                    id={overId}
                    className="flex items-start gap-2 rounded-md bg-warning-subtle p-2 text-sm text-warning-text"
                    data-testid={overId}
                  >
                    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <div className="flex flex-col gap-0.5">
                      {over.map((o) => (
                        <p key={o.type}>
                          {t(`plan.offer.over${o.type}`, {
                            used: formatNumber(o.used),
                            limit: formatNumber(o.limit),
                            plan: offer.name,
                          })}
                        </p>
                      ))}
                    </div>
                  </div>
                ) : null}
                {current ? (
                  otherInterval ? (
                    <Button
                      loading={busy === `${offer.key}:${otherInterval}`}
                      disabled={busy !== null}
                      onClick={() => void choose(offer, otherInterval)}
                    >
                      {t('plan.offer.switchInterval', {
                        interval: t(`plan.interval.${otherInterval}Lower`),
                      })}
                    </Button>
                  ) : null
                ) : offer.by_agreement ? (
                  <p className="text-sm text-muted">
                    <span className="block font-medium text-text">{t('plan.contactUs')}</span>
                    {t('plan.enterpriseHint')}
                  </p>
                ) : canBuy ? (
                  <Button
                    variant={bigger ? 'primary' : 'secondary'}
                    loading={busy === `${offer.key}:${razorpay ? (buyInterval ?? '') : ''}`}
                    disabled={busy !== null || over.length > 0}
                    aria-describedby={over.length > 0 ? overId : undefined}
                    onClick={() => void choose(offer, razorpay ? buyInterval : undefined)}
                  >
                    {t(bigger ? 'plan.offer.upgradeTo' : 'plan.offer.moveTo', { name: offer.name })}
                  </Button>
                ) : unpriced ? null : !bigger ? (
                  <p className="text-sm text-muted">
                    {t('plan.offer.moveByContact', { name: offer.name })}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Which currency the prices are in, and why (0.8.2, founder 2026-12-16): the billing country's, the default country's
 * while no billing details are entered, or INR while the paying country's own currency has no prices yet.
 */
function CurrencyReason({ plan }: { plan: OrganisationPlan }) {
  const { t, locale } = useI18n();
  const currency = plan.currency;
  if (!currency || !plan.currency_reason) return null;
  const country = plan.paying_country ? countryName(plan.paying_country, locale) : '';
  const text =
    plan.currency_reason === 'fallback'
      ? t('plan.currency.fallback', { currency, wanted: plan.wanted_currency ?? '' })
      : plan.currency_reason === 'default_country'
        ? t('plan.currency.defaultCountry', { currency, country })
        : plan.currency_reason === 'billing_country'
          ? t('plan.currency.billingCountry', { currency, country })
          : null;
  if (!text) return null;
  return (
    <p
      className="text-sm text-text"
      data-testid="plan-currency-reason"
      data-reason={plan.currency_reason}
    >
      {text}
    </p>
  );
}

/**
 * The tax sentence under the prices (0.8.2, GST rule of 2026-12-15): INR prices are before GST and GST is added (an
 * Indian card or UPI always pays it; a payer outside India is told that a foreign card gets it back); another
 * currency is before tax, paid by a card issued outside India without GST.
 */
function TaxNote({ plan }: { plan: OrganisationPlan }) {
  const { t, formatNumber } = useI18n();
  const gst = (plan.tax_note ?? (plan.currency === 'INR' ? 'gst' : 'before_tax')) === 'gst';
  const abroad = !!plan.paying_country && plan.paying_country !== 'IN';
  // ED-89: Paddle (the Merchant of Record, preselected outside India) adds the local tax and invoices
  const paddle = plan.payment_providers[0]?.kind === 'paddle';
  // ED-99: Stripe alone (we sell): a payment from abroad, our invoice, any local tax Stripe adds shown on it
  const stripe =
    plan.payment_providers.length > 0 && plan.payment_providers.every((p) => p.kind === 'stripe');
  return (
    <p
      className="text-sm text-muted"
      data-testid="plan-gst-note"
      data-tax={gst ? 'gst' : 'before_tax'}
    >
      {gst
        ? t('plan.offer.gstNote', {
            rate: formatNumber(GST_RATE_BP / 10_000, { style: 'percent' }),
          })
        : t('plan.offer.taxNote')}
      {gst && abroad ? <> {t('plan.offer.gstRefundAbroad')}</> : null}
      {!gst && plan.currency ? (
        paddle ? (
          <> {t('plan.offer.taxNotePaddle')}</>
        ) : stripe ? (
          <> {t('plan.offer.taxNoteStripe', { currency: plan.currency })}</>
        ) : (
          <> {t('plan.offer.taxNoteAbroad', { currency: plan.currency })}</>
        )
      ) : null}
    </p>
  );
}

type Translate = ReturnType<typeof useI18n>['t'];

/** What a plan includes, in plain words, from the plan's own data (the API's `PlanOffer`). */
function offerFeatures(
  offer: PlanOffer,
  t: Translate,
  formatNumber: (n: number) => string,
  locale: string,
): string[] {
  const lines: string[] = [];
  const { assets, licenses, users } = offer.limits;
  lines.push(
    assets === null
      ? t('plan.offer.assetsUnlimited')
      : t(offer.by_agreement ? 'plan.offer.assetsAgreement' : 'plan.offer.assets', {
          count: formatNumber(assets),
        }),
  );
  lines.push(
    licenses === null
      ? t('plan.offer.licensesUnlimited')
      : t('plan.offer.licenses', { count: formatNumber(licenses) }),
  );
  lines.push(
    users === null
      ? t('plan.offer.usersUnlimited')
      : t('plan.offer.users', { count: formatNumber(users) }),
  );
  // ED-81: the files the plan stores and how long it keeps the audit log
  const storage = offer.quotas?.storage_bytes ?? offer.limits.storage_bytes ?? null;
  lines.push(
    storage === null || storage === undefined
      ? t('plan.offer.storageUnlimited')
      : t(offer.by_agreement ? 'plan.offer.storageAgreement' : 'plan.offer.storage', {
          size: storageSize(storage, locale),
        }),
  );
  if (offer.quotas) {
    lines.push(t('plan.offer.auditRetention', { count: offer.quotas.audit_retention_months }));
  }
  if (offer.features.location_scoping) lines.push(t('plan.offer.siteRoles'));
  if (offer.features.chat_alerts) lines.push(t('plan.offer.chatAlerts'));
  if (offer.features.saml) lines.push(t('plan.offer.samlIncluded'));
  else if (offer.addons_allowed.includes('saml')) lines.push(t('plan.offer.samlAddon'));
  lines.push(
    offer.api_requests_per_minute === null
      ? t('plan.offer.apiAgreement')
      : t('plan.offer.api', { count: formatNumber(offer.api_requests_per_minute) }),
  );
  if (offer.by_agreement) lines.push(t('plan.offer.customLimits'), t('plan.offer.invoiced'));
  return lines;
}

interface OverLimit {
  /** The suffix of the message key: `Assets`, `Users` or `Licenses`. */
  type: 'Assets' | 'Users' | 'Licenses';
  used: number;
  limit: number;
}

/** The limits of a smaller plan the organisation is over now (needs the usage: Administrators only). */
function overLimits(offer: PlanOffer, usage: OrganisationPlan['usage']): OverLimit[] {
  if (!usage) return [];
  const out: OverLimit[] = [];
  const check = (type: OverLimit['type'], used: number, limit: number | null) => {
    if (limit !== null && used > limit) out.push({ type, used, limit });
  };
  check('Assets', usage.active_assets, offer.limits.assets);
  check('Users', usage.users, offer.limits.users);
  check('Licenses', usage.licenses, offer.limits.licenses);
  return out;
}
