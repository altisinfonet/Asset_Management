'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { planWarningLines, UsageMeter } from '@/components/plan/plan-banner';
import { SectionHeader } from '@/components/registry/section-header';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { planApi, type CardPlan, type OrganisationPlan, type PlanOffer } from '@/lib/plan/api';
import { PLAN_KEY, usePlan } from '@/lib/plan/queries';

const CARD_PLANS: readonly string[] = ['starter', 'pro'];

/**
 * Settings > Plan and billing (M6-BILL-02, M6-BILL-05; ED-77): the plan in force, how it is paid, the
 * usage of each limit as a bar (active assets: retired, disposed and archived ones never count), the
 * warnings, the contract of an operator-managed plan, and what the plan includes. An invoiced plan says
 * "Your plan is managed by your account manager" and offers nothing to buy; otherwise the plans on offer,
 * with the placeholder checkout of the fake payment provider until the real provider is chosen (F-17).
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
  const { t, formatNumber, formatDate } = useI18n();
  const warnings = planWarningLines(plan, t, formatNumber, formatDate);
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
        <Offers plan={plan} />
      )}
    </>
  );
}

/** The plans on offer, with the placeholder checkout (card plans) or "Contact us" (Enterprise). */
function Offers({ plan }: { plan: OrganisationPlan }) {
  const { t, formatNumber } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState<CardPlan | null>(null);
  const [error, setError] = useState<UiError | null>(null);

  const choose = async (offer: PlanOffer) => {
    if (!CARD_PLANS.includes(offer.key)) return;
    setBusy(offer.key as CardPlan);
    setError(null);
    try {
      const next = await planApi.checkout(offer.key as CardPlan);
      client.setQueryData(PLAN_KEY, next);
      toast({ variant: 'success', title: t('plan.changed', { name: next.plan.name }) });
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(null);
    }
  };

  const offers = plan.offers;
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
      <FormError
        message={error ? `${t('plan.changeFailed')} ${uiErrorText(t, error)}` : null}
        requestId={error?.requestId}
      />
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {offers.map((offer, rank) => {
          const current = offer.key === plan.plan.key;
          const bigger = rank > currentRank;
          const over = current || bigger ? [] : overLimits(offer, plan.usage);
          const canBuy = offer.checkout && plan.checkout_available;
          const overId = `plan-offer-${offer.key}-over`;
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
                {offer.price ? (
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
                {current ? null : offer.by_agreement ? (
                  <p className="text-sm text-muted">
                    <span className="block font-medium text-text">{t('plan.contactUs')}</span>
                    {t('plan.enterpriseHint')}
                  </p>
                ) : canBuy ? (
                  <Button
                    variant={bigger ? 'primary' : 'secondary'}
                    loading={busy === offer.key}
                    disabled={busy !== null || over.length > 0}
                    aria-describedby={over.length > 0 ? overId : undefined}
                    onClick={() => void choose(offer)}
                  >
                    {t(bigger ? 'plan.offer.upgradeTo' : 'plan.offer.moveTo', { name: offer.name })}
                  </Button>
                ) : !bigger ? (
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
