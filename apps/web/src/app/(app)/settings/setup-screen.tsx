'use client';

import { CircleCheck, CircleDashed, CircleSlash, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/cn';
import {
  STEP_KEYS,
  finishedCount,
  onboardingApi,
  type Onboarding,
  type OnboardingStepKey,
  type OnboardingStepState,
} from '@/lib/onboarding/api';
import { useOnboarding, useSetOnboarding } from '@/lib/onboarding/queries';
import { useRoles } from '@/lib/registry/queries';
import { routes } from '@/lib/routes';
import { OrganisationForm } from '@/components/onboarding/organisation-form';
import { SectionHeader } from '@/components/registry/section-header';
import { InviteDialog } from './users-screen';

const STATE_STYLE: Record<
  OnboardingStepState,
  { tone: NonNullable<BadgeProps['tone']>; icon: LucideIcon }
> = {
  pending: { tone: 'neutral', icon: CircleDashed },
  done: { tone: 'success', icon: CircleCheck },
  skipped: { tone: 'info', icon: CircleSlash },
};

/** The first step still to do (the one the guide opens on), else the first one. */
function firstPending(guide: Onboarding): OnboardingStepKey {
  return guide.steps.find((s) => s.state === 'pending')?.key ?? STEP_KEYS[0]!;
}

/**
 * The first-run set-up guide (M4-TOPS-03, ED-60): five steps, each one skippable, shared by the
 * organisation's administrators. Lives at Settings > Set-up guide, so it can be opened again at any
 * time; the dashboard shows a card while the guide is open. The first visit records that the guide
 * was started.
 */
export function SetupScreen() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t('setup.title')} section="setup" />
      <SetupGuide />
    </div>
  );
}

function SetupGuide() {
  const { t, formatDate } = useI18n();
  const { me } = useAuth();
  const { toast } = useToast();
  const guide = useOnboarding();
  const setGuide = useSetOnboarding();
  const roles = useRoles();
  const [expanded, setExpanded] = useState<OnboardingStepKey | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const startedHere = useRef(false);
  const data = guide.data;

  // The first opening of an offered guide is recorded (started_at), once.
  useEffect(() => {
    if (!data || data.status !== 'open' || data.started_at || startedHere.current) return;
    startedHere.current = true;
    onboardingApi.start().then(setGuide, () => undefined);
  }, [data, setGuide]);

  if (guide.isError) return <Banner tone="danger">{t('setup.loadFailed')}</Banner>;
  if (!data) return <Skeleton className="h-64 w-full" />;

  const current = expanded ?? firstPending(data);
  const done = finishedCount(data);
  const orgName = me?.tenant.name ?? '';

  async function run(
    key: string,
    call: () => Promise<Onboarding>,
    after?: (g: Onboarding) => void,
  ) {
    setBusy(key);
    try {
      const next = await call();
      setGuide(next);
      after?.(next);
    } catch {
      toast({ variant: 'danger', title: t('setup.saveFailed') });
    } finally {
      setBusy(null);
    }
  }

  const mark = (step: OnboardingStepKey, state: OnboardingStepState) =>
    run(
      `${step}:${state}`,
      () => onboardingApi.setStep(step, state),
      (next) => {
        // move on to the next step still to do (or stay when the step went back on the list)
        if (state !== 'pending') {
          const following = next.steps.find(
            (s) => s.state === 'pending' && STEP_KEYS.indexOf(s.key) > STEP_KEYS.indexOf(step),
          );
          setExpanded(following?.key ?? next.steps.find((s) => s.state === 'pending')?.key ?? null);
        }
      },
    );

  const stepActions = (step: OnboardingStepKey, state: OnboardingStepState, withDone = true) =>
    state === 'pending' ? (
      <>
        {withDone ? (
          <Button
            variant="primary"
            loading={busy === `${step}:done`}
            onClick={() => void mark(step, 'done')}
          >
            {t('setup.markDone')}
          </Button>
        ) : null}
        <Button loading={busy === `${step}:skipped`} onClick={() => void mark(step, 'skipped')}>
          {t('setup.skip')}
        </Button>
      </>
    ) : (
      <Button
        variant="ghost"
        loading={busy === `${step}:pending`}
        onClick={() => void mark(step, 'pending')}
      >
        {t('setup.undo')}
      </Button>
    );

  const skipButton = (step: OnboardingStepKey) => (
    <Button loading={busy === `${step}:skipped`} onClick={() => void mark(step, 'skipped')}>
      {t('setup.skip')}
    </Button>
  );

  function body(step: OnboardingStepKey, state: OnboardingStepState): ReactNode {
    const a = data!.activation;
    switch (step) {
      case 'details':
        return state === 'pending' ? (
          <OrganisationForm
            fields="name"
            headingLevel={4}
            submitLabel={t('setup.steps.details.save')}
            onSaved={() => mark('details', 'done')}
            extraActions={skipButton('details')}
          />
        ) : (
          <div className="flex flex-wrap gap-2">{stepActions(step, state)}</div>
        );
      case 'currency':
        return state === 'pending' ? (
          <OrganisationForm
            fields="currency"
            headingLevel={4}
            submitLabel={t('setup.steps.currency.save')}
            onSaved={() => mark('currency', 'done')}
            extraActions={skipButton('currency')}
          />
        ) : (
          <div className="flex flex-wrap gap-2">{stepActions(step, state)}</div>
        );
      case 'team':
        return (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setInviting(true)}>{t('setup.steps.team.invite')}</Button>
              <Button asChild variant="link">
                <Link href={routes.settings('users')}>{t('setup.steps.team.manage')}</Link>
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">{stepActions(step, state)}</div>
          </div>
        );
      case 'import':
        return (
          <div className="flex flex-col gap-3">
            {a.first_asset_at ? (
              <p className="text-base text-success-text">{t('setup.steps.import.haveAssets')}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild>
                <Link href={routes.importNew()}>{t('setup.steps.import.start')}</Link>
              </Button>
              <span className="text-sm text-muted">{t('setup.steps.import.template')}</span>
            </div>
            <div className="flex flex-wrap gap-2">{stepActions(step, state)}</div>
          </div>
        );
      case 'labels':
        return (
          <div className="flex flex-col gap-3">
            {a.first_label_printed_at ? (
              <p className="text-base text-success-text">
                {t('setup.steps.labels.printed', { date: formatDate(a.first_label_printed_at) })}
              </p>
            ) : !a.first_asset_at ? (
              <p className="text-base text-muted">{t('setup.steps.labels.noAssets')}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild>
                <Link href={routes.assets}>{t('setup.steps.labels.open')}</Link>
              </Button>
              <span className="text-sm text-muted">{t('setup.steps.labels.how')}</span>
            </div>
            <div className="flex flex-wrap gap-2">{stepActions(step, state)}</div>
          </div>
        );
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-base text-muted">{t('setup.description', { name: orgName })}</p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <span className="text-sm font-medium text-text" data-testid="setup-progress">
              {t('setup.progress', { done, total: STEP_KEYS.length })}
            </span>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-sunken"
              role="progressbar"
              aria-label={t('setup.progress', { done, total: STEP_KEYS.length })}
              aria-valuemin={0}
              aria-valuemax={STEP_KEYS.length}
              aria-valuenow={done}
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${(done / STEP_KEYS.length) * 100}%` }}
              />
            </div>
          </div>
          {data.status === 'open' ? (
            <Button
              variant="ghost"
              loading={busy === 'dismiss'}
              onClick={() =>
                void run(
                  'dismiss',
                  () => onboardingApi.dismiss(),
                  () => toast({ variant: 'success', title: t('setup.hidden') }),
                )
              }
            >
              {t('setup.hide')}
            </Button>
          ) : null}
        </div>
      </div>

      {data.status === 'completed' ? (
        <Banner
          tone="success"
          title={t('setup.completedTitle')}
          action={
            <Button asChild>
              <Link href={routes.dashboard}>{t('setup.toDashboard')}</Link>
            </Button>
          }
        >
          {t('setup.completedBody')}
        </Banner>
      ) : data.status !== 'open' ? (
        <Banner
          tone="info"
          action={
            <Button
              loading={busy === 'start'}
              onClick={() =>
                void run(
                  'start',
                  () => onboardingApi.start(),
                  () => toast({ variant: 'success', title: t('setup.shown') }),
                )
              }
            >
              {t('setup.show')}
            </Button>
          }
        >
          {t('setup.hiddenBanner')}
        </Banner>
      ) : null}

      <ol aria-label={t('setup.stepList')} className="flex flex-col gap-2">
        {data.steps.map((s, index) => {
          const style = STATE_STYLE[s.state];
          const open = current === s.key;
          const title = t(`setup.steps.${s.key}.title`);
          const panelId = `setup-step-${s.key}`;
          return (
            <li
              key={s.key}
              className={cn(
                'rounded-lg border bg-surface',
                open ? 'border-border-strong' : 'border-border',
              )}
              data-testid={`setup-step-${s.key}`}
            >
              <h3 className="text-lg">
                <button
                  type="button"
                  className="flex min-h-(--size-control) w-full items-center gap-3 rounded-lg px-4 py-3 text-start hover:bg-sunken"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setExpanded(open ? null : s.key)}
                >
                  <span
                    aria-hidden
                    className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sunken text-sm font-medium text-text"
                  >
                    {index + 1}
                  </span>
                  <span className="flex-1 font-semibold text-text">
                    <span className="sr-only">
                      {t('setup.stepHeading', { n: index + 1, title })}
                    </span>
                    <span aria-hidden>{title}</span>
                  </span>
                  <Badge tone={style.tone} icon={style.icon}>
                    {t(`setup.states.${s.state}`)}
                  </Badge>
                </button>
              </h3>
              {open ? (
                <div id={panelId} className="flex flex-col gap-3 px-4 pb-4">
                  <p className="text-base text-muted">{t(`setup.steps.${s.key}.body`)}</p>
                  {body(s.key, s.state)}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      <InviteDialog
        open={inviting}
        onOpenChange={setInviting}
        roles={roles.data ?? []}
        onInvited={() =>
          data.steps.find((s) => s.key === 'team')?.state === 'pending'
            ? mark('team', 'done')
            : undefined
        }
      />
    </div>
  );
}
