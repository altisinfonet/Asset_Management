'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AcceptTerms } from '@/components/auth/accept-terms';
import { AuthCard, AuthCardFooter, AuthLayout, authLinkClass } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { LegalLinks } from '@/components/legal-links';
import { useT } from '@/i18n';
import { TENANT_INACTIVE, toUiError } from '@/lib/api';
import { appReturnUrl, handOffToApp, isPhoneSignIn } from '@/lib/auth/app-handoff';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import {
  federatedApi,
  type FederatedFlow,
  type FederatedProviderId,
  PROVIDER_NAMES,
  takeFlow,
} from '@/lib/auth/federated';
import { errorCode, isStatus, MIN_PASSWORD_LENGTH, passwordFieldError } from '@/lib/auth/messages';
import { safeNext } from '@/lib/auth/next-url';
import type { LoginResponse, MfaMethod, TenantChoice } from '@/lib/auth/types';
import { routes } from '@/lib/routes';
import { MfaChallenge } from '../../login/mfa-challenge';
import { SignupCreateOrganisation } from '../../login/signup-steps';
import { TenantStep } from '../../login/tenant-step';

type Ticket = NonNullable<LoginResponse['federated']>;

type Step =
  | { kind: 'working' }
  | { kind: 'app'; href: string }
  | { kind: 'error'; message: string; requestId?: string; back: 'login' | 'signup' | 'security' }
  | { kind: 'tenant'; tenants: TenantChoice[]; ticket: string }
  | { kind: 'mfa'; challengeId: string; methods: MfaMethod[] }
  | { kind: 'details'; ticket: Ticket }
  | { kind: 'signup-create'; signup: NonNullable<LoginResponse['signup']> };

/** The callback runs once per page load, even when React mounts the screen twice (development). */
let handled: string | null = null;

/** For tests: forget the callback handled by an earlier render. */
export function resetFederatedCallback(): void {
  handled = null;
}

/**
 * The page Google or Microsoft sends the browser back to (`/auth/callback/<provider>/?code=..&state=..`, ED-98). It
 * hands the code and the state to the API, which checks them against its sealed flow cookie, redeems the code with the
 * provider and verifies the ID token. Then, like the sign-in page: signed in, the second step (the person's own
 * authenticator: the provider's sign-in never replaces it), the choice of organisation, or, for a new person whose
 * email the provider verified, the sign-up form (name, password, Terms) and the "Create your organisation" step.
 * From Account > Security the same page finishes linking the provider to the signed-in person's account.
 *
 * The code and the state are removed from the address bar at once; the flow is read once (a reload cannot repeat it).
 *
 * A sign-in started in the phone app (ED-105: its `state` starts with `m.`) is not finished here: the page hands the
 * provider's answer to the app (`assettracker://auth/federated`), which finishes it with its own sealed flow, and
 * shows "Return to the app" in case the phone did not switch by itself.
 */
export function FederatedCallback({ provider }: { provider: FederatedProviderId }) {
  const t = useT();
  const router = useRouter();
  const auth = useAuth();
  const name = PROVIDER_NAMES[provider];
  const [step, setStep] = useState<Step>({ kind: 'working' });
  const [submitting, setSubmitting] = useState(false);
  const [tenantError, setTenantError] = useState<{ message: string; requestId?: string } | null>(
    null,
  );
  const flowRef = useRef<FederatedFlow | null>(null);
  const nextRef = useRef<string>(routes.dashboard);
  /** Set once THIS page signed the person in (a link from Account > Security happens in a signed-in browser). */
  const [signedIn, setSignedIn] = useState(false);

  const backOf = (flow: FederatedFlow | null): 'login' | 'signup' | 'security' =>
    flow?.intent === 'link' ? 'security' : flow?.intent === 'sign_up' ? 'signup' : 'login';

  const describe = (err: unknown) => {
    const code = errorCode(err);
    const ui = toUiError(err);
    if (isStatus(err, 429)) return { message: t('federated.errors.tooMany') };
    if (code === 'federated-not-linked')
      return { message: t('federated.errors.notLinked', { provider: name }) };
    if (code === 'federated-email-unverified')
      return { message: t('federated.errors.emailUnverified', { provider: name }) };
    if (code === 'federated-state-invalid') return { message: t('federated.errors.stateInvalid') };
    if (code === 'federated-token-invalid')
      return {
        message: t('federated.errors.tokenInvalid', { provider: name }),
        requestId: ui.requestId,
      };
    if (code === 'federated-provider-error')
      return {
        message: t('federated.errors.providerError', { provider: name }),
        requestId: ui.requestId,
      };
    if (code === 'federated-already-linked')
      return { message: t('federated.errors.alreadyLinked', { provider: name }) };
    if (code === 'signup-disabled') return { message: t('signup.closed') };
    if (code === TENANT_INACTIVE) return { message: t('error.tenantInactive') };
    return { message: t(ui.messageKey), requestId: ui.requestId };
  };

  const fail = (err: unknown) => {
    setStep({ kind: 'error', ...describe(err), back: backOf(flowRef.current) });
    setSubmitting(false);
  };

  const completeSignIn = async () => {
    setSignedIn(true);
    const result = await auth.refresh();
    if (result.status === 'tenant_inactive') {
      setStep({ kind: 'error', message: t('error.tenantInactive'), back: 'login' });
    } else if (result.status === 'error') {
      setStep({
        kind: 'error',
        message: t(result.error.messageKey),
        requestId: result.error.requestId,
        back: 'login',
      });
    }
    // signed in: the effect below leaves this page
  };

  const handleResponse = async (response: LoginResponse) => {
    setSubmitting(false);
    if (response.status === 'mfa_required' && response.mfa) {
      setStep({
        kind: 'mfa',
        challengeId: response.mfa.challenge_id,
        methods: response.mfa.methods,
      });
    } else if (response.status === 'tenant_selection_required' && response.federated) {
      setStep({
        kind: 'tenant',
        tenants: response.tenants ?? [],
        ticket: response.federated.ticket,
      });
    } else if (response.status === 'signup_details_required' && response.federated) {
      setStep({ kind: 'details', ticket: response.federated });
    } else if (response.status === 'signup_organisation_required' && response.signup?.step) {
      setStep({ kind: 'signup-create', signup: response.signup });
    } else if (response.status === 'authenticated') {
      await completeSignIn();
    } else {
      setStep({ kind: 'error', message: t('error.unknown'), back: 'login' });
    }
  };

  const status = auth.state.status;
  useEffect(() => {
    if (!signedIn) return;
    if (status === 'authenticated') router.replace(nextRef.current);
    else if (status === 'mfa_enrolment_required') router.replace(routes.mfaEnrol(nextRef.current));
  }, [signedIn, status, router]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const key = url.search;
    if (handled === key) return;
    handled = key;
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const providerError = url.searchParams.get('error');
    // the code and the state never stay in the address bar (history, screenshots, a shared link)
    window.history.replaceState(null, '', url.pathname);

    if (isPhoneSignIn(state)) {
      // ED-105: the phone app's sign-in; the browser's flow (if any) is left alone and the API is not called
      const href = appReturnUrl(url.searchParams);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is read once, after the page loaded
      setStep({ kind: 'app', href });
      handOffToApp(href);
      return;
    }

    const flow = takeFlow();
    const mine = flow && flow.provider === provider ? flow : null;
    flowRef.current = mine;
    nextRef.current = safeNext(mine?.next);

    if (providerError || !code || !state) {
      setStep({
        kind: 'error',
        message:
          providerError === 'access_denied'
            ? t('federated.errors.cancelled', { provider: name })
            : providerError
              ? t('federated.errors.providerError', { provider: name })
              : t('federated.errors.stateInvalid'),
        back: backOf(mine),
      });
      return;
    }

    if (mine?.intent === 'link') {
      // a new page load: the session's CSRF token comes with `GET /v1/auth/me` before the mutation
      authApi
        .getMe()
        .then(() => federatedApi.link(provider, code, state))
        .then(() => router.replace(`${routes.security}?linked=${provider}`))
        .catch(fail);
      return;
    }
    federatedApi.callback(provider, code, state).then(handleResponse).catch(fail);
    // runs once per page load (see `handled`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const backLink = (back: 'login' | 'signup' | 'security') =>
    back === 'security' ? (
      <Link href={routes.security} className={authLinkClass}>
        {t('federated.backToSecurity')}
      </Link>
    ) : back === 'signup' ? (
      <Link href={routes.signup} className={authLinkClass}>
        {t('federated.backToSignup')}
      </Link>
    ) : (
      <Link href={routes.login} className={authLinkClass}>
        {t('federated.backToLogin')}
      </Link>
    );

  return (
    <AuthLayout>
      {step.kind === 'working' ? (
        <AuthCard title={t('federated.working', { provider: name })}>
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <span className="sr-only">{t('federated.working', { provider: name })}</span>
          </div>
        </AuthCard>
      ) : null}

      {step.kind === 'app' ? (
        <AuthCard title={t('federated.app.title')} focusHeading>
          <p className="text-muted">{t('federated.app.body', { provider: name })}</p>
          <a href={step.href} className={buttonVariants({ variant: 'primary' })}>
            {t('federated.app.open')}
          </a>
        </AuthCard>
      ) : null}

      {step.kind === 'error' ? (
        <AuthCard title={t('federated.failedTitle', { provider: name })} focusHeading>
          <FormError message={step.message} requestId={step.requestId} />
          <AuthCardFooter>{backLink(step.back)}</AuthCardFooter>
        </AuthCard>
      ) : null}

      {step.kind === 'tenant' ? (
        <TenantStep
          tenants={step.tenants}
          submitting={submitting}
          error={tenantError}
          onSelect={(slug) => {
            setSubmitting(true);
            setTenantError(null);
            federatedApi
              .continueWith(step.ticket, slug)
              .then(handleResponse)
              .catch((err: unknown) => {
                // the ticket lasts 10 minutes: past that, start again
                if (isStatus(err, 400, 401)) fail(err);
                else {
                  setTenantError(describe(err));
                  setSubmitting(false);
                }
              });
          }}
          onBack={() => router.replace(routes.login)}
        />
      ) : null}

      {step.kind === 'mfa' ? (
        <MfaChallenge
          challengeId={step.challengeId}
          methods={step.methods}
          email={t('federated.accountOf', { provider: name })}
          onVerified={completeSignIn}
          onExpired={() =>
            setStep({ kind: 'error', message: t('login.mfa.challengeExpired'), back: 'login' })
          }
          onBack={() => router.replace(routes.login)}
        />
      ) : null}

      {step.kind === 'details' ? (
        <FederatedSignupDetails
          provider={provider}
          ticket={step.ticket}
          onDone={(response) => void handleResponse(response)}
          onExpired={(err) => {
            flowRef.current = { provider, intent: 'sign_up' };
            fail(err);
          }}
        />
      ) : null}

      {step.kind === 'signup-create' ? (
        <SignupCreateOrganisation
          signup={step.signup}
          onTimedOut={() => router.replace(routes.loginWith({ reason: 'expired' }))}
          onOtherEmail={() => router.replace(routes.signup)}
        />
      ) : null}
      <LegalLinks className="justify-center text-sm text-muted" linkClassName="hover:text-text" />
    </AuthLayout>
  );
}

type FieldKey = 'display_name' | 'password' | 'accept_terms';
const ORDER: FieldKey[] = ['display_name', 'password', 'accept_terms'];

/**
 * A new person whose email Google or Microsoft verified (ED-98): no mail to open, but their name, a password (every
 * account keeps one: it confirms sensitive changes and still signs in if the provider account is lost) and the Terms.
 * The answer is the "Create your organisation" step.
 */
function FederatedSignupDetails({
  provider,
  ticket,
  onDone,
  onExpired,
}: {
  provider: FederatedProviderId;
  ticket: Ticket;
  onDone: (response: LoginResponse) => void;
  onExpired: (err: unknown) => void;
}) {
  const t = useT();
  const name = PROVIDER_NAMES[provider];
  const [displayName, setDisplayName] = useState(ticket.display_name ?? '');
  const [password, setPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = ORDER.find((f) => found[f]);
    if (first === 'accept_terms') document.getElementById('federated-accept-terms')?.focus();
    else if (first) document.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Partial<Record<FieldKey, string>> = {};
    if (!displayName.trim()) found.display_name = t('signup.errors.nameRequired');
    if (password.length < MIN_PASSWORD_LENGTH)
      found.password = t('password.tooShort', { min: MIN_PASSWORD_LENGTH });
    if (!acceptTerms) found.accept_terms = t('signup.acceptTermsRequired');
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return focusFirst(found);
    setSubmitting(true);
    try {
      const response = await federatedApi.signUp({
        ticket: ticket.ticket,
        display_name: displayName.trim(),
        password,
        accept_terms: true,
      });
      onDone(response);
    } catch (err) {
      setSubmitting(false);
      const code = errorCode(err);
      if (isStatus(err, 401) || code === 'federated-state-invalid' || code === 'signup-disabled') {
        onExpired(err);
      } else if (isStatus(err, 429)) setFormError({ message: t('signup.errors.tooMany') });
      else if (isStatus(err, 422)) {
        const ui = toUiError(err);
        const byField: Partial<Record<FieldKey, string>> = {};
        const pw = passwordFieldError(err);
        if (pw) byField.password = pw;
        for (const fe of ui.fieldErrors) {
          const key = fe.pointer.replace(/^\//, '') as FieldKey;
          if (ORDER.includes(key)) byField[key] ??= fe.message;
        }
        setErrors(byField);
        if (Object.keys(byField).length > 0) focusFirst(byField);
        else setFormError({ message: t('error.validation'), requestId: ui.requestId });
      } else {
        const ui = toUiError(err);
        setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
      }
    }
  };

  return (
    <AuthCard
      title={t('federated.details.title')}
      description={t('federated.details.description', {
        provider: name,
        email: ticket.email ?? '',
      })}
      focusHeading
    >
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-4">
        <Field label={t('signup.name')} required error={errors.display_name}>
          {(control) => (
            <Input
              name="display_name"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              {...control}
            />
          )}
        </Field>
        <PasswordField
          label={t('signup.password')}
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          hint={t('federated.details.passwordHint', { min: MIN_PASSWORD_LENGTH })}
        />
        <AcceptTerms
          id="federated-accept-terms"
          checked={acceptTerms}
          onChange={(v) => {
            setAcceptTerms(v);
            if (v) setErrors((current) => ({ ...current, accept_terms: undefined }));
          }}
          error={errors.accept_terms}
        />
        <FormError message={formError?.message} requestId={formError?.requestId} />
        <Button type="submit" variant="primary" loading={submitting}>
          {t('federated.details.submit')}
        </Button>
      </form>
      <AuthCardFooter>
        <Link href={routes.signup} className={authLinkClass}>
          {t('federated.backToSignup')}
        </Link>
      </AuthCardFooter>
    </AuthCard>
  );
}
