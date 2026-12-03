'use client';

import { ListChecks } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { STEP_KEYS, finishedCount, onboardingApi } from '@/lib/onboarding/api';
import { useOnboarding, useSetOnboarding } from '@/lib/onboarding/queries';
import { routes } from '@/lib/routes';

/**
 * The set-up guide on the dashboard (M4-TOPS-03, ED-60), for administrators of an organisation whose
 * guide is open. The very first time (the guide was never opened) the dashboard takes them straight
 * to it: that is the invited owner's first sign-in. Other roles never ask for the guide, so they see
 * nothing here.
 */
export function SetupCard() {
  const { t } = useI18n();
  const { me } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const guide = useOnboarding();
  const setGuide = useSetOnboarding();
  const [hiding, setHiding] = useState(false);
  const data = guide.data;
  const firstVisit = data?.status === 'open' && !data.started_at;

  useEffect(() => {
    if (firstVisit) router.replace(routes.settings('setup'));
  }, [firstVisit, router]);

  if (!guide.allowed || !data || data.status !== 'open') return null;
  const done = finishedCount(data);

  const hide = async () => {
    setHiding(true);
    try {
      setGuide(await onboardingApi.dismiss());
      toast({ variant: 'success', title: t('setup.hidden') });
    } catch {
      toast({ variant: 'danger', title: t('setup.saveFailed') });
    } finally {
      setHiding(false);
    }
  };

  return (
    <section
      aria-labelledby="setup-card-title"
      className="flex flex-col gap-3 rounded-lg border border-primary bg-primary-subtle p-4 sm:flex-row sm:items-center"
      data-testid="setup-card"
    >
      <ListChecks aria-hidden className="size-6 shrink-0 text-primary-text" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id="setup-card-title" className="text-lg font-semibold text-text">
          {t('setupCard.title', { name: me?.tenant.name ?? '' })}
        </h2>
        <p className="text-base text-text">{t('setupCard.body')}</p>
        <p className="text-sm text-muted">
          {t('setup.progress', { done, total: STEP_KEYS.length })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="primary">
          <Link href={routes.settings('setup')}>
            {done === 0 ? t('setupCard.start') : t('setupCard.continue')}
          </Link>
        </Button>
        <Button
          variant="ghost"
          loading={hiding}
          aria-label={t('setupCard.hideLabel')}
          onClick={() => void hide()}
        >
          {t('setupCard.hide')}
        </Button>
      </div>
    </section>
  );
}
