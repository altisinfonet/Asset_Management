'use client';

import { CalendarClock, CalendarX, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n';
import type { License } from '@/lib/licenses/api';
import { expiryState } from '@/lib/licenses/helpers';

/** "12 of 25", with an "Over-assigned" badge (icon and words, never colour alone). */
export function SeatsBadge({ license }: { license: License }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex flex-wrap items-center gap-2" data-testid="license-seats">
      <span>{t('licenses.seatsUsed', { used: license.seats_used, total: license.seats })}</span>
      {license.over_assigned ? (
        <Badge tone="danger" icon={TriangleAlert}>
          {t('licenses.overAssigned')}
        </Badge>
      ) : null}
    </span>
  );
}

/** "Expired" or "Expiring soon" (30 days), nothing for a licence that is fine or perpetual. */
export function ExpiryBadge({ license }: { license: License }) {
  const { t } = useI18n();
  const state = expiryState(license);
  if (state === 'expired') {
    return (
      <Badge tone="danger" icon={CalendarX}>
        {t('licenses.expired')}
      </Badge>
    );
  }
  if (state === 'soon') {
    return (
      <Badge tone="warning" icon={CalendarClock}>
        {t('licenses.expiringSoon')}
      </Badge>
    );
  }
  return null;
}
