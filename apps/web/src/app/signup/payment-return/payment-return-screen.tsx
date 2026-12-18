'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { isPaymentRequired, newOrganisationApi, signupApi } from '@/lib/plan/api';
import {
  hostedReturnOf,
  takeHostedStash,
  type HostedCheckoutStash,
} from '@/lib/plan/hosted-checkout';
import { routes } from '@/lib/routes';

type State =
  | { kind: 'working' }
  | { kind: 'pending' }
  | { kind: 'failed'; resume: HostedCheckoutStash['resume'] | null }
  | { kind: 'lost' }
  | { kind: 'error'; message: string; requestId?: string };

/**
 * The way back from PayU's hosted page for a PAID CREATION (ED-85 phase 2): sign-up on Starter or Pro, or Create an
 * organisation in the app. The API verified PayU's answer and sent the browser here with `checkout` and `result`;
 * the page sends the SAME call again with `checkout_id` (kept in this tab's `sessionStorage` before leaving), the API
 * finds the payment paid and creates the organisation, and the dashboard opens. Nothing in the address is trusted.
 */
export function PaymentReturnScreen() {
  const { t } = useI18n();
  const [state, setState] = useState<State>({ kind: 'working' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const back = hostedReturnOf(window.location.search);
    const stash = back ? takeHostedStash(back.checkoutId) : null;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    /** The same call as before PayU's page, with the checkout id: the API finds the payment paid and creates. */
    const create = (checkoutId: string, resume: NonNullable<HostedCheckoutStash['resume']>) => {
      const payment = { checkout_id: checkoutId, provider_response: {} };
      const call =
        resume.kind === 'signup'
          ? signupApi.checkout(resume.token, resume.plan, resume.name, payment)
          : resume.acceptTerms
            ? // 0.8.6 (AUDIT B.129): the Terms box the step asked for was ticked before PayU's page
              newOrganisationApi.create(resume.name, resume.plan, payment, undefined, true)
            : newOrganisationApi.create(resume.name, resume.plan, payment);
      return call
        .then((answer) => {
          if (isPaymentRequired(answer)) throw new Error('The payment was not accepted.');
          // a full load: the new session is read and the set-up guide shows
          window.location.assign(routes.dashboard);
        })
        .catch((err: unknown) => {
          const ui = toUiError(err);
          setState({
            kind: 'error',
            message: t('signup.paymentReturn.createFailed'),
            ...(ui.requestId ? { requestId: ui.requestId } : {}),
          });
        });
    };
    // the state follows once the effect has run (never a state change inside it)
    const decided: Promise<State | null> = Promise.resolve(
      !back || !stash?.resume
        ? { kind: 'lost' }
        : back.result === 'pending'
          ? { kind: 'pending' }
          : back.result === 'failed'
            ? { kind: 'failed', resume: stash.resume }
            : null,
    );
    void decided.then((next) => {
      if (next) setState(next);
      else if (back && stash?.resume) void create(back.checkoutId, stash.resume);
    });
  }, [t]);

  const again =
    state.kind === 'failed' && state.resume?.kind === 'signup'
      ? routes.signupVerify(state.resume.token)
      : routes.dashboard;

  return (
    <AuthLayout>
      <AuthCard title={t('signup.paymentReturn.title')}>
        <div className="flex flex-col gap-3" data-testid="payment-return" data-state={state.kind}>
          {state.kind === 'working' ? (
            <div role="status" className="flex flex-col gap-2">
              <Skeleton className="h-5 w-2/3" />
              <span className="text-sm text-muted">{t('signup.paymentReturn.working')}</span>
            </div>
          ) : null}
          {state.kind === 'pending' ? (
            <Banner tone="info">{t('signup.paymentReturn.pending')}</Banner>
          ) : null}
          {state.kind === 'failed' ? (
            <>
              <Banner tone="danger">{t('signup.paymentReturn.failed')}</Banner>
              <div>
                <Button asChild variant="secondary">
                  <Link href={again}>{t('signup.paymentReturn.again')}</Link>
                </Button>
              </div>
            </>
          ) : null}
          {state.kind === 'lost' ? (
            <Banner tone="warning">{t('signup.paymentReturn.lost')}</Banner>
          ) : null}
          {state.kind === 'error' ? (
            <FormError
              message={state.message}
              {...(state.requestId ? { requestId: state.requestId } : {})}
            />
          ) : null}
        </div>
      </AuthCard>
    </AuthLayout>
  );
}
