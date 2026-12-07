'use client';

import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { licensesApi } from '@/lib/licenses/api';
import { routes } from '@/lib/routes';

/**
 * "Licences" on an asset or a person (M5-LIC-04): the seats held now, each linking to its licence.
 * Shown only to users who read licences (`license:read`, org-wide; ED-66).
 */
export function LicenseSeatsCard({ holder, id }: { holder: 'asset' | 'person'; id: string }) {
  const { t, formatDate } = useI18n();
  const { can } = useAuth();
  const allowed = can('license:read');
  const seats = useQuery({
    queryKey: ['licenses', 'holder-seats', holder, id],
    queryFn: () => (holder === 'asset' ? licensesApi.assetSeats(id) : licensesApi.personSeats(id)),
    enabled: allowed,
    retry: false,
  });
  if (!allowed) return null;
  const headingId = `license-seats-${holder}`;
  return (
    <section
      aria-labelledby={headingId}
      data-testid="license-seats-card"
      className="flex max-w-3xl flex-col gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold text-text">
        <KeyRound aria-hidden className="size-4" />
        {t('licenseCard.heading')}
      </h2>
      {seats.isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : seats.error ? (
        <p className="text-base text-muted">{t('licenseCard.loadFailed')}</p>
      ) : (seats.data?.data.length ?? 0) === 0 ? (
        <p className="text-base text-muted">{t('licenseCard.none')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {seats.data!.data.map((seat) => (
            <li key={seat.id} className="flex flex-wrap items-baseline justify-between gap-2">
              <Link
                href={routes.licenseView(seat.license_id)}
                className="rounded-sm text-primary-text underline underline-offset-2"
              >
                {seat.license_name}
              </Link>
              <span className="text-sm text-muted">
                {t('licenseView.seats.since')} {formatDate(seat.assigned_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
