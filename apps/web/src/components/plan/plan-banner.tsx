'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Banner } from '@/components/ui/banner';
import { useI18n, type Translator } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import { storageSize } from '@/lib/error-text';
import { routes } from '@/lib/routes';
import {
  PLAN_MANAGE,
  PLAN_PAGE,
  shareOf,
  type OrganisationPlan,
  type PlanWarning,
} from '@/lib/plan/api';
import { usePlan } from '@/lib/plan/queries';
import { usePlanRefusalOnScreen } from '@/lib/plan/refusal';

const ACTION_LINK = 'text-sm font-medium text-primary-text underline underline-offset-4';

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
  'storage_at_limit',
  'storage_over_limit',
  'in_grace',
  'assets_near_limit',
  'users_near_limit',
  'licenses_near_limit',
  'storage_near_limit',
  'audit_retention_reducing',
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
  locale = 'en',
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
    | 'licenses_at_limit'
    | 'storage_near_limit'
    | 'storage_at_limit';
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
      case 'storage_near_limit':
      case 'storage_at_limit': {
        // ED-81: sizes, not counts ("You are using 950 MB of the 1 GB of files ...")
        const limit = plan.limits.storage_bytes;
        lines.push({
          key,
          tone: key.endsWith('at_limit') ? 'danger' : 'warning',
          text: t(`plan.warnings.${nearKey(key)}`, {
            used: plan.usage ? storageSize(plan.usage.storage_bytes, locale) : '',
            limit: limit === null || limit === undefined ? '' : storageSize(limit, locale),
            plan: plan.plan.name,
          }),
        });
        break;
      }
      case 'storage_over_limit': {
        // ED-81 (2026-12-10): over the plan's storage since a day; nothing is deleted, new uploads are refused
        const limit = plan.limits.storage_bytes;
        lines.push({
          key,
          tone: 'warning',
          // ED-94 (M6-TOPS-05): after 12 months over, the day the oldest files are removed
          text: t(
            plan.storage_cleanup_on
              ? short
                ? 'plan.warnings.storage_cleanup_short'
                : 'plan.warnings.storage_cleanup'
              : short
                ? 'plan.warnings.storage_over_limit_short'
                : 'plan.warnings.storage_over_limit',
            {
              used: plan.usage ? storageSize(plan.usage.storage_bytes, locale) : '',
              limit: limit === null || limit === undefined ? '' : storageSize(limit, locale),
              plan: plan.plan.name,
              date: plan.storage_over_since ? formatDate(plan.storage_over_since) : '',
              cleanup: plan.storage_cleanup_on ? formatDate(plan.storage_cleanup_on) : '',
            },
          ),
        });
        break;
      }
      case 'audit_retention_reducing': {
        const pending = plan.audit_retention?.pending;
        lines.push({
          key,
          tone: 'info',
          text: t('plan.warnings.audit_retention_reducing', {
            date: pending ? formatDate(pending.purge_from) : '',
            count: pending?.months ?? 0,
            plan: plan.plan.name,
          }),
        });
        break;
      }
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
  const { t, formatNumber, formatDate, locale } = useI18n();
  const { can } = useAuth();
  const pathname = usePathname();
  const plan = usePlan();
  // a plan refusal on the page already says it, with its own link: one message, not two
  const refusalShown = usePlanRefusalOnScreen();
  if (!plan.data || refusalShown) return null;
  // ED-81: the notice of a shorter audit log is for the people who manage the organisation
  const [first] = planWarningLines(plan.data, t, formatNumber, formatDate, locale).filter(
    (w) => w.key !== 'audit_retention_reducing' || can(PLAN_MANAGE),
  );
  if (!first) return null;
  // the plan page shows every warning itself
  if (pathname?.replace(/\/+$/, '') === PLAN_PAGE) return null;
  return (
    <div data-testid="plan-banner" data-warning={first.key} className="mb-4">
      <Banner
        tone={first.tone === 'danger' ? 'warning' : first.tone}
        action={
          can(PLAN_MANAGE) ? (
            first.key === 'storage_over_limit' ? (
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                <Link href={routes.settings('data-export')} className={ACTION_LINK}>
                  {t('plan.banner.dataExport')}
                </Link>
                <Link href={PLAN_PAGE} className={ACTION_LINK}>
                  {t('plan.banner.planAndBilling')}
                </Link>
              </span>
            ) : (
              <Link href={PLAN_PAGE} className={ACTION_LINK}>
                {t('plan.banner.seePlan')}
              </Link>
            )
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
  format,
  warning,
  extra,
}: {
  label: string;
  hint?: string;
  used: number;
  limit: number | null;
  testId?: string;
  /** How a number is written (sizes for the storage meter, ED-81); counts by default. */
  format?: (n: number) => string;
  /** The plan's warning about this limit (90 %, at the limit, over it), shown under the meter. */
  warning?: { tone: 'warning' | 'danger' | 'info'; text: string } | null;
  /** A link or two under the warning (the way out: Data export, ED-81). */
  extra?: ReactNode;
}) {
  const { t, formatNumber } = useI18n();
  const show = format ?? ((n: number) => formatNumber(n));
  const share = shareOf(used, limit);
  const text =
    limit === null
      ? t('plan.usageUnlimited', { used: show(used) })
      : t('plan.usageLabel', { used: show(used), limit: show(limit) });
  // the count large, then "of 500" or "(unlimited)" small (founder 2026-12-11: every meter the same shape)
  const usedText = show(used);
  const rest = text.startsWith(usedText) ? text.slice(usedText.length) : null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid={testId}>
      <span className="text-sm font-medium text-muted">{label}</span>
      <p className="text-base text-text tabular-nums">
        {rest === null ? (
          text
        ) : (
          <>
            <span className="text-xl font-semibold">{usedText}</span>
            <span className="text-sm text-muted">{rest}</span>
          </>
        )}
      </p>
      {limit === null ? (
        // no bar without a limit, but the same space, so the hints line up
        <div aria-hidden className="h-2" />
      ) : (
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
      {warning ? (
        <p
          className={cn(
            'text-sm font-medium',
            warning.tone === 'danger'
              ? 'text-danger-text'
              : warning.tone === 'warning'
                ? 'text-warning-text'
                : 'text-text',
          )}
          data-testid={testId ? `${testId}-warning` : undefined}
        >
          {warning.text}
        </p>
      ) : null}
      {extra}
    </div>
  );
}
