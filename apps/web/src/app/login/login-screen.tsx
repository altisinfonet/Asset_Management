'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthCard, AuthCardFooter, AuthLayout, authLinkClass } from '@/components/auth/auth-layout';
import { FederatedButtons } from '@/components/auth/federated-buttons';
import { LegalLinks } from '@/components/legal-links';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { describeLoginError, type DescribedError } from '@/lib/auth/messages';
import { safeNext } from '@/lib/auth/next-url';
import type { LoginResponse, MfaMethod, TenantChoice } from '@/lib/auth/types';
import { useSignupOpen } from '@/lib/plan/signup';
import { routes } from '@/lib/routes';
import { MfaChallenge } from './mfa-challenge';
import { SignupConfirmEmail, SignupCreateOrganisation } from './signup-steps';
import { TenantStep } from './tenant-step';

type SignupResume = NonNullable<LoginResponse['signup']>;

type Step =
  | { kind: 'credentials' }
  | { kind: 'tenant'; tenants: TenantChoice[] }
  | { kind: 'mfa'; challengeId: string; methods: MfaMethod[] }
  /** ED-78 (2026-12-09): the email and password of a sign-up not finished yet. */
  | { kind: 'signup-confirm'; email: string }
  | { kind: 'signup-create'; signup: SignupResume };

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Sign in (wireframe WEB-01): email + password, then optionally a tenant choice (the email
 * exists in several organisations) and the MFA challenge (TOTP or recovery code). The server
 * answers every wrong-credentials case with the same 401, and so does this screen.
 *
 * A person who signed up but did not finish signs in here too (ED-78, 2026-12-09): with the
 * sign-up's email and password the server answers "confirm your email" (the link was not opened:
 * Send again) or the "Create your organisation" step, which this screen shows in place.
 */
export function LoginScreen() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const auth = useAuth();
  const next = safeNext(params.get('next'));
  const reason = params.get('reason');
  // M6-TOPS-01 (ED-78): "Create an organisation" only while the server takes sign-ups
  const signupOpen = useSignupOpen();

  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<DescribedError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** Field that gets focus when the credentials card (re)appears. */
  const focusOnCredentials = useRef<'email' | 'password'>('email');

  // Email has focus when the page opens; back from a later step, the field the user needs next.
  useEffect(() => {
    if (step.kind !== 'credentials') return;
    if (focusOnCredentials.current === 'password') passwordRef.current?.focus();
    else {
      emailRef.current?.focus();
      emailRef.current?.select();
    }
  }, [step.kind]);

  const status = auth.state.status;
  useEffect(() => {
    if (status === 'authenticated') router.replace(next);
    else if (status === 'mfa_enrolment_required') router.replace(routes.mfaEnrol(next));
  }, [status, next, router]);

  // A suspended organisation's session (ED-58): this browser still holds it, so say why it is not let in.
  const reasonMessage =
    status === 'tenant_inactive'
      ? t('error.tenantInactive')
      : reason === 'expired'
        ? t('login.reason.expired')
        : reason === 'signed_out'
          ? t('login.reason.signedOut')
          : reason === 'password_reset'
            ? t('login.reason.passwordReset')
            : null;

  const signIn = async (tenantSlug?: string) => {
    setSubmitting(true);
    setFormError(null);
    setNotice(null);
    try {
      const response = await authApi.login({
        email: email.trim(),
        password,
        ...(tenantSlug ? { tenant_slug: tenantSlug } : {}),
      });
      await handleResponse(response);
    } catch (err) {
      setFormError(describeLoginError(err, t));
      if (step.kind !== 'credentials') setStep({ kind: 'credentials' });
      setSubmitting(false);
    }
  };

  const handleResponse = async (response: LoginResponse) => {
    if (response.status === 'mfa_required' && response.mfa) {
      setStep({
        kind: 'mfa',
        challengeId: response.mfa.challenge_id,
        methods: response.mfa.methods,
      });
      setSubmitting(false);
    } else if (response.status === 'tenant_selection_required') {
      setStep({ kind: 'tenant', tenants: response.tenants ?? [] });
      setSubmitting(false);
    } else if (response.status === 'signup_verification_required' && response.signup) {
      setPassword('');
      setStep({ kind: 'signup-confirm', email: response.signup.email });
      setSubmitting(false);
    } else if (response.status === 'signup_organisation_required' && response.signup?.step) {
      setPassword('');
      setStep({ kind: 'signup-create', signup: response.signup });
      setSubmitting(false);
    } else {
      // Authenticated: load the principal; the effect above then leaves this screen.
      await completeSignIn();
    }
  };

  const completeSignIn = async () => {
    const result = await auth.refresh();
    if (result.status === 'tenant_inactive') {
      // The organisation was suspended between the password and the session (B.60): the same words as the API's.
      setStep({ kind: 'credentials' });
      setFormError({ message: t('error.tenantInactive') });
      setSubmitting(false);
    } else if (result.status === 'error') {
      setFormError({ message: t(result.error.messageKey), requestId: result.error.requestId });
      setSubmitting(false);
    }
    // On success the screen stays in its busy state until the redirect effect navigates away.
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!email.trim()) found.email = t('login.errors.emailRequired');
    else if (!EMAIL_SHAPE.test(email.trim())) found.email = t('login.errors.emailInvalid');
    if (!password) found.password = t('login.errors.passwordRequired');
    setErrors(found);
    if (found.email) emailRef.current?.focus();
    else if (found.password) passwordRef.current?.focus();
    else void signIn();
  };

  const backToCredentials = (message?: string, focus: 'email' | 'password' = 'password') => {
    focusOnCredentials.current = focus;
    setStep({ kind: 'credentials' });
    setPassword('');
    setNotice(message ?? null);
    setFormError(null);
    setSubmitting(false);
  };

  return (
    <AuthLayout>
      {step.kind === 'credentials' ? (
        <AuthCard
          title={t('login.title')}
          description={t('login.description')}
          focusHeading={false}
        >
          {reasonMessage && !formError && !notice ? (
            <Banner tone="info">{reasonMessage}</Banner>
          ) : null}
          {notice ? <Banner tone="warning">{notice}</Banner> : null}
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <Field label={t('login.email')} required error={errors.email}>
              {(control) => (
                <Input
                  ref={emailRef}
                  type="email"
                  name="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  {...control}
                />
              )}
            </Field>
            <PasswordField
              label={t('login.password')}
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
              error={errors.password}
              inputRef={passwordRef}
              labelAside={
                <Link href={routes.forgotPassword} className={authLinkClass}>
                  {t('login.forgot')}
                </Link>
              }
            />
            <FormError message={formError?.message} requestId={formError?.requestId} />
            <Button type="submit" variant="primary" loading={submitting} className="mt-1">
              {t('login.submit')}
            </Button>
          </form>
          {/* ED-98: Sign in with Google / Microsoft, only those the Cloud has switched on */}
          <FederatedButtons intent="sign_in" next={next} />
          {signupOpen ? (
            <AuthCardFooter>
              {/* ED-78 (2026-12-09): a person signs up first; the organisation comes after the email */}
              <span className="inline-flex flex-wrap items-center gap-x-1.5">
                <span className="text-sm text-muted">{t('signup.noAccount')}</span>
                <Link href={routes.signup} className={authLinkClass}>
                  {t('signup.link')}
                </Link>
              </span>
            </AuthCardFooter>
          ) : null}
        </AuthCard>
      ) : null}

      {step.kind === 'tenant' ? (
        <TenantStep
          tenants={step.tenants}
          submitting={submitting}
          error={formError}
          onSelect={(slug) => void signIn(slug)}
          onBack={() => backToCredentials()}
        />
      ) : null}

      {step.kind === 'mfa' ? (
        <MfaChallenge
          challengeId={step.challengeId}
          methods={step.methods}
          email={email.trim()}
          onVerified={completeSignIn}
          onExpired={() => backToCredentials(t('login.mfa.challengeExpired'))}
          onBack={() => backToCredentials(undefined, 'email')}
        />
      ) : null}

      {step.kind === 'signup-confirm' ? (
        <SignupConfirmEmail
          email={step.email}
          onOtherEmail={() => backToCredentials(undefined, 'email')}
        />
      ) : null}

      {step.kind === 'signup-create' ? (
        <SignupCreateOrganisation
          signup={step.signup}
          onTimedOut={() => backToCredentials(t('signup.signedIn.timedOut'))}
          onOtherEmail={() => backToCredentials(undefined, 'email')}
        />
      ) : null}
      {/* 0.8.5 (lawyer brief F-6): the Terms of Service and the Privacy policy, below the card */}
      <LegalLinks className="justify-center text-sm text-muted" linkClassName="hover:text-text" />
    </AuthLayout>
  );
}
