'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard, ExternalLink, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { planWarningLines, UsageMeter } from '@/components/plan/plan-banner';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { SectionHeader } from '@/components/registry/section-header';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n, type TranslationKey } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { uiErrorText } from '@/lib/error-text';
import {
  planApi,
  type BillingInterval,
  type CardPlan,
  type CardSubscription,
  type OrganisationPlan,
  type PlanInvoice,
  type PlanOffer,
} from '@/lib/plan/api';
import { PLAN_KEY, usePlan } from '@/lib/plan/queries';
import { CheckoutLoadError, openCheckout } from '@/lib/plan/razorpay-checkout';

const CARD_PLANS: readonly string[] = ['starter', 'pro'];

/**
 * Settings > Plan and billing (M6-BILL-02, M6-BILL-05; ED-77): the plan in force, how it is paid, the
 * usage of each limit as a bar (active assets: retired, disposed and archived ones never count), the
 * warnings, the contract of an operator-managed plan, and what the plan includes. An invoiced plan says
 * "Your plan is managed by your account manager" and offers nothing to buy; otherwise the plans on offer.
 * With Razorpay (ED-79, plan decision 33) the offers show their prices (monthly or yearly), buying opens
 * Razorpay Checkout and the API verifies the payment; a plan paid by card shows its subscription (renewal,
 * a failed payment with the link to update the payment method, Cancel subscription) and Razorpay's
 * invoices. The fake provider (development and tests) keeps the placeholder checkout that changes the plan
 * at once. Organisation-wide Administrators only (`organisation:manage`).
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
  const { t, formatNumber, formatDate } = useI18n();
  const failed = plan.subscription?.payment_state === 'payment_failed';
  // a failed payment is told once, in the subscription section with its link to fix it
  const warnings = planWarningLines(plan, t, formatNumber, formatDate).filter(
    (w) => !(failed && w.key === 'in_grace'),
  );
  return (
    <>
      <section
        aria-labelledby="plan-current"
        className="flex max-w-3xl flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        data-testid="plan-current"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm text-muted">{t('plan.current')}</span>
            <h3 id="plan-current" className="text-xl font-semibold text-text">
              {t('plan.planName', { name: plan.plan.name })}
            </h3>
          </div>
          <Badge tone={plan.payment === 'invoiced' ? 'info' : 'neutral'} icon={CreditCard}>
            {t(`plan.paidBy.${plan.payment}`)}
          </Badge>
        </div>
        {warnings.map((w) => (
          <Banner key={w.key} tone={w.tone === 'danger' ? 'danger' : w.tone}>
            {w.text}
          </Banner>
        ))}
        {plan.usage ? (
          <>
            <h4 className="text-base font-semibold text-text">{t('plan.usage')}</h4>
            <UsageMeter
              label={t('plan.meters.assets')}
              hint={t('plan.meters.assetsHint')}
              used={plan.usage.active_assets}
              limit={plan.limits.assets}
              testId="plan-meter-assets"
            />
            <UsageMeter
              label={t('plan.meters.users')}
              used={plan.usage.users}
              limit={plan.limits.users}
              testId="plan-meter-users"
            />
            <UsageMeter
              label={t('plan.meters.licenses')}
              used={plan.usage.licenses}
              limit={plan.limits.licenses}
              testId="plan-meter-licenses"
            />
          </>
        ) : null}
        <p className="text-sm text-muted">
          {plan.api_requests_per_minute === null
            ? t('plan.apiRateUnlimited')
            : t('plan.apiRate', { count: formatNumber(plan.api_requests_per_minute) })}
        </p>
        {plan.contract ? (
          <div className="flex flex-col gap-1">
            <h4 className="text-base font-semibold text-text">{t('plan.contract')}</h4>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-base text-text">
              {plan.contract.start ? (
                <li>{t('plan.contractStart', { date: formatDate(plan.contract.start) })}</li>
              ) : null}
              {plan.contract.end ? (
                <li>{t('plan.contractEnd', { date: formatDate(plan.contract.end) })}</li>
              ) : null}
              {plan.contract.grace_ends_on ? (
                <li>{t('plan.graceEnds', { date: formatDate(plan.contract.grace_ends_on) })}</li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </section>

      {plan.subscription ? <SubscriptionSection plan={plan} sub={plan.subscription} /> : null}

      <section
        aria-labelledby="plan-includes"
        className="flex max-w-3xl flex-col gap-2 rounded-lg border border-border bg-surface p-4"
      >
        <h3 id="plan-includes" className="text-base font-semibold text-text">
          {t('plan.includes')}
        </h3>
        <ul className="flex flex-col gap-1.5" data-testid="plan-includes">
          {plan.includes.map((line) => (
            <li key={line} className="flex items-start gap-2 text-base text-text">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              {line}
            </li>
          ))}
        </ul>
      </section>

      {plan.managed_by_account_manager ? (
        <div className="max-w-3xl" data-testid="plan-managed">
          <Banner tone="info" title={t('plan.managed')}>
            {t('plan.managedHint')}
          </Banner>
        </div>
      ) : (
        <>
          <Offers plan={plan} />
          {plan.payment_provider === 'razorpay' ? <Invoices /> : null}
        </>
      )}
    </>
  );
}

const STATE_TONE: Record<CardSubscription['payment_state'], NonNullable<BadgeProps['tone']>> = {
  paid: 'success',
  payment_failed: 'danger',
  cancelled: 'neutral',
};

/**
 * The card subscription at Razorpay (ED-79): the plan and how often it is paid, whether the last payment
 * went through, when it renews or ends, the way out of a failed payment (Razorpay's own page to update
 * the payment method, a new tab) and Cancel subscription (it stays until the end of the paid period).
 */
function SubscriptionSection({ plan, sub }: { plan: OrganisationPlan; sub: CardSubscription }) {
  const { t, formatDate } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const name = plan.offers.find((o) => o.key === sub.plan)?.name ?? plan.plan.name;
  const ends = sub.cancel_at_period_end || sub.payment_state === 'cancelled';
  const grace = plan.contract?.grace_ends_on;
  const canCancel = sub.payment_state !== 'cancelled' && !sub.cancel_at_period_end;
  return (
    <section
      aria-labelledby="plan-subscription"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="plan-subscription"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 id="plan-subscription" className="text-base font-semibold text-text">
            {t('plan.subscription.title')}
          </h3>
          <p className="text-base text-text">
            {t('plan.subscription.summary', {
              plan: name,
              interval: t(`plan.interval.${sub.interval}Lower`),
            })}
          </p>
        </div>
        <Badge tone={STATE_TONE[sub.payment_state]} data-testid="plan-subscription-state">
          {t(`plan.subscription.state.${sub.payment_state}`)}
        </Badge>
      </div>
      {/* after a failed payment the banner below says until when the plan works */}
      {sub.current_period_end && sub.payment_state !== 'payment_failed' ? (
        <p className="text-base text-text" data-testid="plan-subscription-period">
          {ends
            ? t('plan.subscription.endsOn', { date: formatDate(sub.current_period_end) })
            : t('plan.subscription.renewsOn', {
                date: formatDate(sub.renews_on ?? sub.current_period_end),
              })}
        </p>
      ) : null}
      {sub.payment_state === 'payment_failed' ? (
        <div data-testid="plan-payment-failed">
          <Banner tone="danger">
            <p>
              {grace
                ? t('plan.subscription.failed', { date: formatDate(grace) })
                : t('plan.subscription.failedNoDate')}
            </p>
            {/* below the sentence, not beside it: a phone keeps the sentence readable */}
            {sub.update_payment_url ? (
              <Button asChild variant="primary" className="mt-2">
                <a href={sub.update_payment_url} target="_blank" rel="noopener noreferrer">
                  {t('plan.subscription.updatePayment')}
                  <span className="sr-only"> {t('plan.subscription.updatePaymentHint')}</span>
                  <ExternalLink aria-hidden className="size-4" />
                </a>
              </Button>
            ) : null}
          </Banner>
        </div>
      ) : null}
      {sub.cancel_at_period_end && sub.payment_state !== 'cancelled' ? (
        <p className="text-sm text-muted">{t('plan.subscription.cancelRequested')}</p>
      ) : null}
      {canCancel ? (
        <div>
          <Button onClick={() => setConfirming(true)}>{t('plan.subscription.cancel')}</Button>
        </div>
      ) : null}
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
    </section>
  );
}

const INVOICES_KEY = [...PLAN_KEY, 'invoices'] as const;
const INVOICE_STATES = ['paid', 'issued', 'partially_paid', 'draft', 'cancelled', 'expired'];

/** Razorpay's invoices of the subscription: loaded only when asked for (one call to Razorpay each time). */
function Invoices() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-labelledby="plan-invoices"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      data-testid="plan-invoices"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 id="plan-invoices" className="text-base font-semibold text-text">
            {t('plan.invoices.title')}
          </h3>
          <p className="text-sm text-muted">{t('plan.invoices.description')}</p>
        </div>
        {open ? null : <Button onClick={() => setOpen(true)}>{t('plan.invoices.show')}</Button>}
      </div>
      {open ? <InvoiceList /> : null}
    </section>
  );
}

function InvoiceList() {
  const { t, formatDate, formatCurrency } = useI18n();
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
  const dateOf = (i: PlanInvoice) => i.issued_at ?? i.period_start ?? i.paid_at;
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-left text-base" aria-label={t('plan.invoices.tableLabel')}>
        <thead>
          <tr className="border-b border-border text-sm text-muted">
            <th scope="col" className="py-2 pr-3 font-medium">
              {t('plan.invoices.columns.date')}
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              {t('plan.invoices.columns.amount')}
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              {t('plan.invoices.columns.status')}
            </th>
            <th scope="col" className="py-2 font-medium">
              <span className="sr-only">{t('plan.invoices.columns.invoice')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.data.map((invoice) => {
            const date = dateOf(invoice);
            const shown = date ? formatDate(date) : '-';
            return (
              <tr
                key={invoice.id}
                className="border-b border-border last:border-0"
                data-testid="plan-invoice"
              >
                <td className="py-2 pr-3 whitespace-nowrap">{shown}</td>
                <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(invoice.amount / 100, invoice.currency)}
                </td>
                <td className="py-2 pr-3">
                  <Badge tone={invoice.status === 'paid' ? 'success' : 'neutral'}>
                    {INVOICE_STATES.includes(invoice.status)
                      ? t(`plan.invoices.status.${invoice.status}` as TranslationKey)
                      : invoice.status}
                  </Badge>
                </td>
                <td className="py-2 text-right">
                  {invoice.url ? (
                    <a
                      href={invoice.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('plan.invoices.viewLabel', { date: shown })}
                      className="inline-flex items-center gap-1 text-primary-text underline underline-offset-4"
                    >
                      {t('plan.invoices.view')}
                      <ExternalLink aria-hidden className="size-4" />
                    </a>
                  ) : null}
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
  const { t, formatNumber, formatCurrency } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const razorpay = plan.payment_provider === 'razorpay';
  const sub = plan.subscription;
  const offers = plan.offers;
  const bothIntervals = razorpay && offers.some((o) => pricedIntervals(o).length === 2);
  const [interval, setBillingInterval] = useState<BillingInterval>(sub?.interval ?? 'monthly');

  const choose = async (offer: PlanOffer, wanted?: BillingInterval) => {
    if (!CARD_PLANS.includes(offer.key)) return;
    setBusy(`${offer.key}:${wanted ?? ''}`);
    setError(null);
    setLoadFailed(false);
    setDismissed(false);
    try {
      const answer = await planApi.checkout(offer.key as CardPlan, wanted);
      let next = answer;
      if (answer.checkout) {
        // Razorpay: the plan changes only once the API has verified the payment
        const outcome = await openCheckout(answer.checkout);
        if (outcome.status === 'dismissed') {
          setDismissed(true);
          return;
        }
        next = await planApi.confirm(outcome.payment);
      }
      client.setQueryData(PLAN_KEY, next);
      void client.invalidateQueries({ queryKey: INVOICES_KEY });
      toast({ variant: 'success', title: t('plan.changed', { name: next.plan.name }) });
    } catch (err) {
      if (err instanceof CheckoutLoadError) setLoadFailed(true);
      else setError(getApi().toUiError(err));
    } finally {
      setBusy(null);
    }
  };

  const currentRank = offers.findIndex((o) => o.key === plan.plan.key);
  return (
    <section
      aria-labelledby="plan-upgrade"
      className="flex max-w-5xl flex-col gap-3"
      data-testid="plan-offers"
    >
      <div>
        <h3 id="plan-upgrade" className="text-base font-semibold text-text">
          {t('plan.upgrade')}
        </h3>
        <p className="text-base text-muted">{t('plan.upgradeDescription')}</p>
      </div>
      {plan.checkout_available && plan.checkout_placeholder ? (
        <Banner tone="info">{t('plan.placeholder')}</Banner>
      ) : null}
      {!plan.checkout_available ? (
        <Banner tone="info">{t('plan.checkoutUnavailable')}</Banner>
      ) : null}
      {razorpay && sub && sub.payment_state !== 'cancelled' && plan.checkout_available ? (
        <p className="text-sm text-muted" data-testid="plan-change-note">
          {t('plan.changeNote')}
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
              className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-4"
              data-testid={`plan-offer-${offer.key}`}
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-lg font-semibold text-text">{offer.name}</h4>
                  {current ? <Badge tone="primary">{t('plan.yourPlan')}</Badge> : null}
                </div>
                {price ? (
                  <p className="text-base font-medium text-text" data-testid="plan-offer-price">
                    {t(buyInterval === 'yearly' ? 'plan.offer.perYear' : 'plan.offer.perMonth', {
                      amount: formatCurrency(price.amount / 100, price.currency),
                    })}
                  </p>
                ) : unpriced ? (
                  <p className="text-sm text-muted" data-testid="plan-offer-price">
                    {t('plan.offer.pricesNotSet')}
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
                {offerFeatures(offer, t, formatNumber).map((line) => (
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

type Translate = ReturnType<typeof useI18n>['t'];

/** What a plan includes, in plain words, from the plan's own data (the API's `PlanOffer`). */
function offerFeatures(
  offer: PlanOffer,
  t: Translate,
  formatNumber: (n: number) => string,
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
  if (offer.features.location_scoping) lines.push(t('plan.offer.siteRoles'));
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
