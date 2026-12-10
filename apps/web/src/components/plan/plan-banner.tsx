'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Banner } from '@/components/ui/banner';
import { useI18n, type Translator } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import {
  PLAN_MANAGE,
  PLAN_PAGE,
  shareOf,
  type OrganisationPlan,
  type PlanWarning,
} from '@/lib/plan/api';
import { usePlan } from '@/lib/plan/queries';
import { usePlanRefusalOnScreen } from '@/lib/plan/refusal';

export interface PlanWarningLine {
  key: PlanWarning;
  tone: 'warning' | 'danger' | 'info';
  text: string;
}

/** The warnings that matter most first: a lapsed contract, a limit reached, then the rest. */
const ORDER: PlanWarning[] = [
  'lapsed',
  'assets_at_limit',
  'assets_over_limit',
  'users_at_limit',
  'licenses_at_limit',
  'in_grace',
  'assets_near_limit',
  'users_near_limit',
  'licenses_near_limit',
  'contract_ending',
];

/**
 * The sentences of the plan's warnings (ED-77): 90 % of a limit ("You are using 230 of 250 active
 * assets on the Free plan."), a limit reached ("Your plan allows 250 active assets. Retire assets or
 * upgrade."), and the contract ending, in grace or lapsed. A plan paid by card (ED-79) has its own words
 * for the grace after a failed payment or an ended subscription, and for the soft asset limit (over the
 * limit, adding works up to a ceiling until a date). Shared by the banner and the plan page.
 */
export function planWarningLines(
  plan: OrganisationPlan,
  t: Translator['t'],
  formatNumber: (n: number) => string,
  formatDate: (iso: string) => string,
): PlanWarningLine[] {
  const values = (used: number | undefined, limit: number | null) => ({
    used: used === undefined ? '' : formatNumber(used),
    limit: limit === null ? '' : formatNumber(limit),
    plan: plan.plan.name,
  });
  // `usage` is null for people who are not administrators: a near-limit warning then has no numbers in use
  const short = plan.usage === null;
  type LimitWarning =
    | 'assets_near_limit'
    | 'assets_at_limit'
    | 'users_near_limit'
    | 'users_at_limit'
    | 'licenses_near_limit'
    | 'licenses_at_limit';
  const nearKey = (key: LimitWarning) =>
    short && key.endsWith('near_limit')
      ? (`${key}_short` as `${Extract<LimitWarning, `${string}near_limit`>}_short`)
      : key;
  const lines: PlanWarningLine[] = [];
  for (const key of ORDER) {
    if (!plan.warnings.includes(key)) continue;
    switch (key) {
      case 'assets_near_limit':
      case 'assets_at_limit':
        lines.push({
          key,
          tone: key.endsWith('at_limit') ? 'danger' : 'warning',
          text: t(
            `plan.warnings.${nearKey(key)}`,
            values(plan.usage?.active_assets, plan.limits.assets),
          ),
        });
        break;
      case 'assets_over_limit':
        lines.push({
          key,
          tone: 'warning',
          text: t('plan.warnings.assets_over_limit', {
            limit: plan.limits.assets === null ? '' : formatNumber(plan.limits.assets),
            plan: plan.plan.name,
            ceiling: plan.soft_limit ? formatNumber(plan.soft_limit.assets_ceiling) : '',
            date: plan.soft_limit ? formatDate(plan.soft_limit.ends_at) : '',
          }),
        });
        break;
      case 'users_near_limit':
      case 'users_at_limit':
        lines.push({
          key,
          tone: key.endsWith('at_limit') ? 'danger' : 'warning',
          text: t(`plan.warnings.${nearKey(key)}`, values(plan.usage?.users, plan.limits.users)),
        });
        break;
      case 'licenses_near_limit':
      case 'licenses_at_limit':
        lines.push({
          key,
          tone: key.endsWith('at_limit') ? 'danger' : 'warning',
          text: t(
            `plan.warnings.${nearKey(key)}`,
            values(plan.usage?.licenses, plan.limits.licenses),
          ),
        });
        break;
      case 'contract_ending':
        lines.push({
          key,
          tone: 'info',
          text: t('plan.warnings.contract_ending', {
            date: plan.contract?.end ? formatDate(plan.contract.end) : '',
          }),
        });
        break;
      case 'in_grace':
        lines.push({
          key,
          tone: 'warning',
          text: t(
            plan.payment !== 'card'
              ? 'plan.warnings.in_grace'
              : plan.subscription?.payment_state === 'payment_failed'
                ? 'plan.warnings.in_grace_payment_failed'
                : 'plan.warnings.in_grace_card',
            { date: plan.contract?.grace_ends_on ? formatDate(plan.contract.grace_ends_on) : '' },
          ),
        });
        break;
      case 'lapsed':
        lines.push({
          key,
          tone: 'danger',
          text: t(plan.payment === 'card' ? 'plan.warnings.lapsed_card' : 'plan.warnings.lapsed'),
        });
        break;
    }
  }
  return lines;
}

/**
 * The plan banner at the top of every app page (ED-77): the most important warning of the plan, with
 * a link to Settings > Plan and billing for the people who may change the plan. Nothing when the plan
 * has no warning or could not be read.
 */
export function PlanBanner() {
  const { t, formatNumber, formatDate } = useI18n();
  const { can } = useAuth();
  const pathname = usePathname();
  const plan = usePlan();
  // a plan refusal on the page already says it, with its own link: one message, not two
  const refusalShown = usePlanRefusalOnScreen();
  if (!plan.data || refusalShown) return null;
  const [first] = planWarningLines(plan.data, t, formatNumber, formatDate);
  if (!first) return null;
  // the plan page shows every warning itself
  if (pathname?.replace(/\/+$/, '') === PLAN_PAGE) return null;
  return (
    <div data-testid="plan-banner" data-warning={first.key} className="mb-4">
      <Banner
        tone={first.tone === 'danger' ? 'warning' : first.tone}
        action={
          can(PLAN_MANAGE) ? (
            <Link
              href={PLAN_PAGE}
              className="text-sm font-medium text-primary-text underline underline-offset-4"
            >
              {t('plan.banner.seePlan')}
            </Link>
          ) : null
        }
      >
        {first.text}
      </Banner>
    </div>
  );
}

/** A labelled usage bar: "230 of 250" with a meter that turns amber from 90 % and red at the limit. */
export function UsageMeter({
  label,
  hint,
  used,
  limit,
  testId,
}: {
  label: string;
  hint?: string;
  used: number;
  limit: number | null;
  testId?: string;
}) {
  const { t, formatNumber } = useI18n();
  const share = shareOf(used, limit);
  const text =
    limit === null
      ? t('plan.usageUnlimited', { used: formatNumber(used) })
      : t('plan.usageLabel', { used: formatNumber(used), limit: formatNumber(limit) });
  return (
    <div className="flex flex-col gap-1.5" data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-base font-medium text-text">{label}</span>
        <span className="text-base text-text tabular-nums">{text}</span>
      </div>
      {limit === null ? null : (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
          aria-valuetext={text}
          className="h-2 w-full overflow-hidden rounded-full bg-sunken"
        >
          <div
            className={cn(
              'h-full rounded-full',
              share >= 1 ? 'bg-danger' : share >= 0.9 ? 'bg-warning' : 'bg-primary',
            )}
            style={{ width: `${Math.round(share * 100)}%` }}
          />
        </div>
      )}
      {hint ? <span className="text-sm text-muted">{hint}</span> : null}
    </div>
  );
}
