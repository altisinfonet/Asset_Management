'use client';

import Link from 'next/link';
import { useI18n } from '@/i18n';
import type { OperatorUsageSummary } from '@/lib/operator/usage';
import { routes } from '@/lib/routes';

/**
 * The Organisations list's Usage column (M6-TOPS-03, ED-96): requests of the last 24 hours, then the server errors
 * and the 429 answers when there are any; a link to the organisation's Usage page. Kept in its own file so the
 * Organisations screen gains one column and one import.
 */
export function UsageCell({
  organisationId,
  name,
  usage,
}: {
  organisationId: string;
  name: string;
  usage: OperatorUsageSummary | undefined;
}) {
  const { t, formatNumber } = useI18n();
  const c = 'operatorUsage.column';
  if (!usage || usage.requests_24h === 0) {
    return <span className="text-muted">{t(`${c}.none`)}</span>;
  }
  return (
    <span className="flex flex-col items-end">
      <Link
        href={routes.operatorUsage(organisationId)}
        title={t(`${c}.open`, { name })}
        className="text-primary-text underline underline-offset-2"
      >
        {t(`${c}.requests`, { count: usage.requests_24h, n: formatNumber(usage.requests_24h) })}
      </Link>
      {usage.errors_5xx_24h > 0 ? (
        <span className="text-xs font-medium text-danger-text">
          {t(`${c}.errors`, { n: formatNumber(usage.errors_5xx_24h) })}
        </span>
      ) : null}
      {usage.throttled_24h > 0 ? (
        <span className="text-xs text-muted">
          {t(`${c}.throttled`, { n: formatNumber(usage.throttled_24h) })}
        </span>
      ) : null}
    </span>
  );
}
