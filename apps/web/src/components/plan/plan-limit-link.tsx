'use client';

import Link from 'next/link';
import { useT } from '@/i18n';
import type { UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { PLAN_MANAGE, PLAN_PAGE } from '@/lib/plan/api';
import { usePlanRefusalShown } from '@/lib/plan/refusal';

/**
 * "See the plans" next to a plan refusal (`403 plan-limit-reached` / `plan-feature`, ED-77), for the
 * people who may change the plan. Nothing for any other error or anybody else.
 */
export function PlanLimitLink({ error }: { error: UiError | null | undefined }) {
  const t = useT();
  const { can } = useAuth();
  // while it is shown, the plan banner steps aside (one message about the limit)
  usePlanRefusalShown(Boolean(error?.planLimit));
  if (!error?.planLimit || !can(PLAN_MANAGE)) return null;
  return (
    <Link
      href={PLAN_PAGE}
      data-testid="plan-limit-link"
      className="text-sm font-medium text-primary-text underline underline-offset-4"
    >
      {t('plan.refused.seePlans')}
    </Link>
  );
}
