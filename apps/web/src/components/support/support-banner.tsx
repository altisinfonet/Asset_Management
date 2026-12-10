'use client';

import { LifeBuoy, LogOut } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import type { SupportPrincipal } from '@/lib/support/api';

/**
 * The permanent banner of a support session (M6-TOPS-04, ED-82), above every page of the customer's
 * app while this browser is in one: who looks in, for which organisation, at which level and until
 * when, with End session (`POST /v1/auth/logout` ends the support session; the browser goes back to the
 * operator console). The shell keeps it in its sticky top bar, so it cannot be closed or scrolled away:
 * support mode must never be mistaken for the customer's own sign-in.
 */
export function SupportBanner({ support }: { support: SupportPrincipal }) {
  const { t, formatDateTime } = useI18n();
  const { signOut } = useAuth();
  const [ending, setEnding] = useState(false);
  const text = t('support.banner.text', {
    organisation: support.organisation_name,
    operator: support.operator_name,
    level: t(`support.banner.level.${support.level}`),
    time: formatDateTime(support.expires_at),
  });
  return (
    <section
      aria-label={t('support.banner.label')}
      data-testid="support-banner"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b-2 border-warning bg-warning px-3 py-2 text-base font-medium text-warning-on sm:px-4 lg:px-6"
    >
      <LifeBuoy aria-hidden className="size-5 shrink-0" />
      <p role="status" className="min-w-0 flex-1">
        <span className="block">{text}</span>
        <span className="block text-sm font-normal break-words">
          {t('support.banner.reason', { reason: support.reason })}
        </span>
      </p>
      <Button
        size="sm"
        variant="secondary"
        loading={ending}
        onClick={() => {
          setEnding(true);
          void signOut();
        }}
      >
        <LogOut aria-hidden className="size-4" />
        {t('support.banner.end')}
      </Button>
    </section>
  );
}
