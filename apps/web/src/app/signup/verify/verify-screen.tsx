'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  CreateOrganisationStepView,
  type CreateOrganisationActions,
} from '@/components/signup/create-organisation-step';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { errorCode, isStatus } from '@/lib/auth/messages';
import { signupApi, type CreateOrganisationStep } from '@/lib/plan/api';
import { payAndRepeat } from '@/lib/plan/razorpay-checkout';
import { routes } from '@/lib/routes';
import { PasswordStep } from './password-step';

type State =
  | { kind: 'working' }
  | { kind: 'invalid' }
  | { kind: 'expired' }
  | { kind: 'error'; message: string; requestId?: string }
  /** 2026-12-09: the password chosen at sign-up is confirmed (or a new one set) before it is used. */
  | { kind: 'password'; step: CreateOrganisationStep; mode: 'confirm' | 'new' }
  | { kind: 'step'; step: CreateOrganisationStep };

/** Full page load of the dashboard, so the new session is read and the set-up guide shows. */
export function openDashboard(): void {
  window.location.assign(routes.dashboard);
}

/**
 * The link of the sign-up mail (`/signup/verify?token=...`, ED-78 and its amendment of 2026-12-09):
 * confirms the email and opens the second step, "Create your organisation": the organisations that
 * invited the email first (Join), then the organisation's name. Creating or joining signs the person
 * in and opens the dashboard (the set-up guide runs for a new organisation). The same link opens the
 * step again for 7 days, so a reload or a later visit continues where the person left off.
 *
 * Before the step, the person enters the password they chose at sign-up, or sets a new one ("Forgot
 * the password you chose?"), once (2026-12-09): anybody can sign up with anybody's email, so the
 * password a sign-up holds becomes the login's only when the holder of the link confirms it.
 */
export function VerifyScreen() {
  const { t, formatDateTime } = useI18n();
  const token = useSearchParams().get('token');
  const [state, setState] = useState<State>(token ? { kind: 'working' } : { kind: 'invalid' });
  const started = useRef(false);

  /** A link that died (used, expired, unknown) ends the step; anything else is the step's to show. */
  const linkGone = (err: unknown): State | null => {
    if (isStatus(err, 410) || errorCode(err) === 'token-expired') return { kind: 'expired' };
    if (errorCode(err) === 'token-invalid') return { kind: 'invalid' };
    return null;
  };

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    signupApi
      .verify(token)
      .then((step) =>
        setState(
          step.password_confirmed
            ? { kind: 'step', step }
            : { kind: 'password', step, mode: 'confirm' },
        ),
      )
      .catch((err: unknown) => {
        const gone = linkGone(err);
        if (gone) return setState(gone);
        if (isStatus(err, 404)) return setState({ kind: 'invalid' });
        setState({
          kind: 'error',
          message: isStatus(err, 429) ? t('signup.errors.tooMany') : t('signup.verify.failed'),
          requestId: toUiError(err).requestId,
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per token
  }, [token]);

  const actions: CreateOrganisationActions | null = token
    ? {
        create: async (name, acceptTerms) => {
          await signupApi.createOrganisation(token, name, acceptTerms);
          openDashboard();
        },
        checkout: async (name, plan, choice, acceptTerms) => {
          // Razorpay (ED-79): pay first, then the same call creates it; a closed payment page changes nothing
          const done = await payAndRepeat(
            (payment) => signupApi.checkout(token, plan, name, payment, choice, acceptTerms),
            { kind: 'signup', token, plan, ...(name ? { name } : {}) },
          );
          if (done === 'dismissed') return done;
          openDashboard();
          return undefined;
        },
        join: async (invitation, acceptTerms) => {
          await signupApi.join(token, invitation.id, acceptTerms);
          openDashboard();
        },
      }
    : null;

  return (
    <AuthLayout>
      {state.kind === 'working' ? (
        <AuthCard title={t('signup.verify.title')}>
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <span className="sr-only">{t('signup.verify.working')}</span>
          </div>
        </AuthCard>
      ) : null}

      {state.kind === 'invalid' || state.kind === 'expired' ? (
        <AuthCard
          title={
            state.kind === 'expired'
              ? t('signup.verify.expiredTitle')
              : t('signup.verify.invalidTitle')
          }
          description={
            state.kind === 'expired' ? t('signup.verify.expired') : t('signup.verify.invalid')
          }
          focusHeading
        >
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href={routes.signup}>{t('signup.verify.again')}</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href={routes.login}>{t('signup.signIn')}</Link>
            </Button>
          </div>
        </AuthCard>
      ) : null}

      {state.kind === 'error' ? (
        <AuthCard title={t('signup.verify.title')} focusHeading>
          <FormError message={state.message} requestId={state.requestId} />
        </AuthCard>
      ) : null}

      {state.kind === 'password' && token ? (
        <PasswordStep
          token={token}
          step={state.step}
          mode={state.mode}
          onMode={(mode) => setState({ ...state, mode })}
          onDone={(step) => setState({ kind: 'step', step })}
          onGone={(err) => {
            const gone = linkGone(err);
            if (gone) setState(gone);
            return gone !== null;
          }}
        />
      ) : null}

      {state.kind === 'step' && actions ? (
        <AuthCard
          title={t('signup.step.title')}
          description={
            <>
              {t('signup.step.confirmed', { email: state.step.email })}
              {state.step.finish_by ? (
                <> {t('signup.step.finishBy', { date: formatDateTime(state.step.finish_by) })}</>
              ) : null}
            </>
          }
          wide
          focusHeading
        >
          <CreateOrganisationStepView
            step={state.step}
            actions={actions}
            onUnhandled={(err) => {
              const gone = linkGone(err);
              if (gone) setState(gone);
              return gone !== null;
            }}
          />
        </AuthCard>
      ) : null}
    </AuthLayout>
  );
}
