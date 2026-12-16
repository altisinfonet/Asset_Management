'use client';

import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Banner } from '@/components/ui/banner';
import { useI18n } from '@/i18n';
import type { UiError } from '@/lib/api';
import { operatorApi, toOperatorError, type OperatorFunnel } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { UnfinishedSignups } from './unfinished-signups';

const FUNNEL_DAYS = 30;
const FUNNEL_ORDER = [
  'signup_started',
  'email_verified',
  'organisation_created',
  'checkout_completed',
  'first_asset',
  'hundred_assets',
  'first_label_printed',
] as const;

/**
 * Operator console -> Sign-ups (M6-TOPS-01, ED-78, ED-81): the self-service funnel of the last 30 days
 * and the paid but unfinished sign-ups. Counts only. There is no approval of a second Free
 * organisation (founder 2026-12-11): for an exception an operator uses Create organisation.
 */
export function SignupsScreen() {
  const { t, formatNumber } = useI18n();
  const { ended } = useOperatorSession();
  const [funnel, setFunnel] = useState<OperatorFunnel | null>(null);
  const [funnelError, setFunnelError] = useState(false);

  const sessionEnded = useCallback(
    (ui: UiError) => {
      if (ui.status !== 401) return false;
      ended();
      return true;
    },
    [ended],
  );

  useEffect(() => {
    const controller = new AbortController();
    operatorApi
      .funnel(FUNNEL_DAYS, controller.signal)
      .then((data) => {
        setFunnel(data);
        setFunnelError(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!sessionEnded(toOperatorError(err))) setFunnelError(true);
      });
    return () => controller.abort();
  }, [sessionEnded]);

  return (
    <>
      <PageTitle title={t('operatorPlan.signups.title')} />
      <PageHeader
        title={t('operatorPlan.signups.title')}
        description={t('operatorPlan.signups.description')}
      />
      <div className="flex flex-col gap-6">
        <section aria-labelledby="signup-funnel" className="flex flex-col gap-3">
          <h2 id="signup-funnel" className="text-base font-semibold text-text">
            {t('operatorPlan.signups.funnelTitle', { days: FUNNEL_DAYS })}
          </h2>
          {funnelError ? (
            <Banner tone="danger">{t('operatorPlan.signups.funnelFailed')}</Banner>
          ) : (
            <dl
              className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7"
              data-testid="signup-funnel"
            >
              {FUNNEL_ORDER.map((key) => (
                <div
                  key={key}
                  className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-3"
                >
                  <dt className="text-sm text-muted">{t(`operatorPlan.signups.funnel.${key}`)}</dt>
                  <dd className="text-xl font-semibold text-text tabular-nums">
                    {funnel ? formatNumber(funnel.counts[key]) : '-'}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {funnel?.location_mismatches ? (
            <p className="text-sm text-muted" data-testid="location-mismatches">
              {t('operatorPlan.signups.locationMismatches', {
                days: FUNNEL_DAYS,
                total: formatNumber(funnel.location_mismatches.total),
                refused: formatNumber(funnel.location_mismatches.refused),
              })}
            </p>
          ) : null}
        </section>

        <UnfinishedSignups onSessionEnded={sessionEnded} />
      </div>
    </>
  );
}
