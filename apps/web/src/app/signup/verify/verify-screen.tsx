'use client';

import { ApiError } from '@assettracker/api-client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { errorCode, isStatus } from '@/lib/auth/messages';
import { signupApi, type CardPlan } from '@/lib/plan/api';
import { routes } from '@/lib/routes';

type State =
  | { kind: 'working' }
  | { kind: 'invalid' }
  | { kind: 'expired' }
  | { kind: 'error'; message: string; requestId?: string }
  | {
      kind: 'second';
      organisation: string;
      checkoutAvailable: boolean;
      approvalRequested: boolean;
    };

const PAID: ReadonlyArray<{ key: CardPlan; name: string }> = [
  { key: 'starter', name: 'Starter' },
  { key: 'pro', name: 'Pro' },
];

/** Full page load of the dashboard, so the new session is read and the set-up guide shows. */
export function openDashboard(): void {
  window.location.assign(routes.dashboard);
}

function secondOf(err: unknown): State | null {
  if (!(err instanceof ApiError) || err.code !== 'second-free-organisation') return null;
  const body = (typeof err.body === 'object' && err.body !== null ? err.body : {}) as Record<
    string,
    unknown
  >;
  return {
    kind: 'second',
    organisation: typeof body.organisation_name === 'string' ? body.organisation_name : '',
    checkoutAvailable: body.checkout_available === true,
    approvalRequested: body.approval_requested === true,
  };
}

/**
 * The link of the sign-up mail (`/signup/verify?token=...`, ED-78): verifies the email and creates the
 * organisation on the Free plan, then opens the dashboard (signed in; the set-up guide runs). An email
 * that already created a Free organisation (one per person, decision 30) gets the choice of a paid plan
 * (the placeholder checkout while no payment provider is chosen) or asking us to approve a second Free one.
 */
export function VerifyScreen() {
  const t = useT();
  const token = useSearchParams().get('token');
  const [state, setState] = useState<State>(token ? { kind: 'working' } : { kind: 'invalid' });
  const [busy, setBusy] = useState<CardPlan | 'approval' | null>(null);
  const [actionError, setActionError] = useState<{ message: string; requestId?: string } | null>(
    null,
  );
  const started = useRef(false);

  const failed = (err: unknown): State => {
    const second = secondOf(err);
    if (second) return second;
    if (isStatus(err, 410) || errorCode(err) === 'token-expired') return { kind: 'expired' };
    if (isStatus(err, 404)) return { kind: 'invalid' };
    const ui = toUiError(err);
    return {
      kind: 'error',
      message: isStatus(err, 429) ? t('signup.errors.tooMany') : t('signup.verify.failed'),
      requestId: ui.requestId,
    };
  };

  useEffect(() => {
    // the link is spent by its first use: verify exactly once, also under Strict Mode
    if (!token || started.current) return;
    started.current = true;
    signupApi
      .verify(token)
      .then(() => openDashboard())
      .catch((err: unknown) => setState(failed(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per token
  }, [token]);

  const checkout = async (plan: CardPlan) => {
    if (!token) return;
    setBusy(plan);
    setActionError(null);
    try {
      await signupApi.checkout(token, plan);
      openDashboard();
    } catch (err) {
      setBusy(null);
      const next = failed(err);
      if (next.kind === 'error') setActionError(next);
      else if (next.kind !== 'second') setState(next);
      else setActionError({ message: toUiError(err).detail ?? t('signup.verify.failed') });
    }
  };

  const askApproval = async () => {
    if (!token || state.kind !== 'second') return;
    setBusy('approval');
    setActionError(null);
    try {
      await signupApi.requestApproval(token);
      setState({ ...state, approvalRequested: true });
    } catch (err) {
      const next = failed(err);
      if (next.kind === 'error' || next.kind === 'second') {
        setActionError(next.kind === 'error' ? next : { message: t('signup.verify.failed') });
      } else setState(next);
    } finally {
      setBusy(null);
    }
  };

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
          <Button asChild variant="secondary">
            <Link href={routes.signup}>{t('signup.verify.again')}</Link>
          </Button>
        </AuthCard>
      ) : null}

      {state.kind === 'error' ? (
        <AuthCard title={t('signup.verify.title')} focusHeading>
          <FormError message={state.message} requestId={state.requestId} />
        </AuthCard>
      ) : null}

      {state.kind === 'second' ? (
        <AuthCard
          title={
            state.approvalRequested ? t('signup.second.requestedTitle') : t('signup.second.title')
          }
          description={t('signup.second.description', { organisation: state.organisation })}
          wide
          focusHeading
        >
          <p className="text-base text-muted">{t('signup.second.invitations')}</p>
          {state.approvalRequested ? (
            <Banner tone="success">{t('signup.second.requested')}</Banner>
          ) : null}
          {state.checkoutAvailable ? (
            <section aria-labelledby="signup-paid" className="flex flex-col gap-2">
              <h2 id="signup-paid" className="text-base font-semibold text-text">
                {t('signup.second.paid')}
              </h2>
              <Banner tone="info">{t('plan.placeholder')}</Banner>
              <div className="flex flex-wrap gap-2">
                {PAID.map((p) => (
                  <Button
                    key={p.key}
                    variant="primary"
                    loading={busy === p.key}
                    disabled={busy !== null}
                    onClick={() => void checkout(p.key)}
                  >
                    {t('signup.second.choose', { name: p.name })}
                  </Button>
                ))}
              </div>
            </section>
          ) : null}
          {state.approvalRequested ? null : (
            <section aria-labelledby="signup-approval" className="flex flex-col gap-2">
              <h2 id="signup-approval" className="text-base font-semibold text-text">
                {t('signup.second.approval')}
              </h2>
              <p className="text-sm text-muted">{t('signup.second.approvalHint')}</p>
              <div>
                <Button
                  loading={busy === 'approval'}
                  disabled={busy !== null}
                  onClick={() => void askApproval()}
                >
                  {t('signup.second.ask')}
                </Button>
              </div>
            </section>
          )}
          <FormError message={actionError?.message} requestId={actionError?.requestId} />
        </AuthCard>
      ) : null}
    </AuthLayout>
  );
}
