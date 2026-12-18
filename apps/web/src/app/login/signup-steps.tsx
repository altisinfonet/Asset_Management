'use client';

import { useState } from 'react';
import { AuthCard, AuthCardFooter, authLinkClass } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  CreateOrganisationStepView,
  type CreateOrganisationActions,
} from '@/components/signup/create-organisation-step';
import { useI18n, useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import type { LoginResponse } from '@/lib/auth/types';
import { errorCode, isStatus } from '@/lib/auth/messages';
import { signupApi } from '@/lib/plan/api';
import { payAndRepeat } from '@/lib/plan/razorpay-checkout';
import { openDashboard } from '../signup/verify/verify-screen';

/**
 * Signed in with the email and password of a sign-up whose email is not confirmed yet (ED-78,
 * 2026-12-09): the link of the mail must be opened first (the password alone never confirms the
 * mailbox). Send again mails a new link; the earlier one stops working.
 */
export function SignupConfirmEmail({
  email,
  onOtherEmail,
}: {
  email: string;
  onOtherEmail: () => void;
}) {
  const t = useT();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const resend = async () => {
    setSending(true);
    setSent(false);
    setError(null);
    try {
      await signupApi.resend(email);
      setSent(true);
    } catch (err) {
      const ui = toUiError(err);
      setError(
        isStatus(err, 429)
          ? { message: t('signup.errors.tooMany') }
          : { message: t(ui.messageKey), requestId: ui.requestId },
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthCard
      title={t('signup.signedIn.confirmTitle')}
      description={t('signup.signedIn.confirm', { email })}
      focusHeading
    >
      <p className="text-base text-muted">{t('signup.signedIn.notArrived')}</p>
      {sent ? <Banner tone="success">{t('signup.signedIn.resent')}</Banner> : null}
      <FormError message={error?.message} requestId={error?.requestId} />
      <Button loading={sending} onClick={() => void resend()}>
        {t('signup.signedIn.resend')}
      </Button>
      <AuthCardFooter>
        <button type="button" className={authLinkClass} onClick={onOtherEmail}>
          {t('signup.signedIn.otherEmail')}
        </button>
      </AuthCardFooter>
    </AuthCard>
  );
}

/**
 * Signed in with the email and password of a confirmed sign-up that has no organisation yet (ED-78,
 * 2026-12-09): the same "Create your organisation" step as the link of the mail (the organisations
 * that invited the email first, then create), authorised by the sign-in's short-lived token. Creating
 * or joining signs the person in and opens the dashboard; a token that timed out sends them back to
 * sign in again.
 */
export function SignupCreateOrganisation({
  signup,
  onTimedOut,
  onOtherEmail,
}: {
  signup: NonNullable<LoginResponse['signup']>;
  onTimedOut: () => void;
  onOtherEmail: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const token = signup.token ?? '';
  const step = signup.step!;

  const actions: CreateOrganisationActions = {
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
  };

  return (
    <AuthCard
      title={t('signup.step.title')}
      description={
        <>
          {t('signup.step.confirmed', { email: step.email })}
          {step.finish_by ? (
            <> {t('signup.signedIn.finishBy', { date: formatDateTime(step.finish_by) })}</>
          ) : null}
        </>
      }
      wide
      focusHeading
    >
      <CreateOrganisationStepView
        step={step}
        actions={actions}
        onUnhandled={(err) => {
          // the sign-in's token timed out, or the sign-up ended meanwhile: sign in again
          const code = errorCode(err);
          if (code === 'token-expired' || code === 'token-invalid' || isStatus(err, 410)) {
            onTimedOut();
            return true;
          }
          return false;
        }}
      />
      <AuthCardFooter>
        <button type="button" className={authLinkClass} onClick={onOtherEmail}>
          {t('signup.signedIn.otherEmail')}
        </button>
      </AuthCardFooter>
    </AuthCard>
  );
}
