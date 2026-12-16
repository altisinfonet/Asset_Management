'use client';

import QRCode from 'qrcode';
import { Copy } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { RecoveryCodes } from '@/components/auth/recovery-codes';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { useAuth } from '@/lib/auth/auth-context';
import { isStatus, tooManyAttemptsMessage } from '@/lib/auth/messages';
import { safeNext } from '@/lib/auth/next-url';
import { copyText } from '@/lib/clipboard';
import type { MfaEnrolment } from '@/lib/auth/types';
import { routes } from '@/lib/routes';

type Phase =
  | { kind: 'loading' }
  | { kind: 'scan'; enrolment: MfaEnrolment; qrDataUrl: string }
  | { kind: 'recovery'; codes: string[] }
  | { kind: 'error'; message: string };

/** Space the setup key in groups of four so it is easy to read and type. */
function groupSecret(secret: string): string {
  return secret
    .replace(/\s+/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

/**
 * TOTP enrolment (M1-AUTH-04): QR code plus a manual setup key, verify one code to activate, then
 * show the ten recovery codes exactly once. Used right after accepting an invitation or logging in
 * when the tenant requires MFA (the session is limited until this is done; the password is asked
 * again first, independent security review 2026-12-16, L2), and voluntarily from the security page.
 */
export function EnrolScreen() {
  const t = useT();
  const router = useRouter();
  const auth = useAuth();
  const { toast } = useToast();
  const next = safeNext(useSearchParams().get('next'));
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const started = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const status = auth.state.status;
  const mandatory = status === 'mfa_enrolment_required';
  const hasSession = status === 'authenticated' || mandatory;

  useEffect(() => {
    if (status === 'anonymous') router.replace(routes.loginWith({ next }));
  }, [status, next, router]);

  const showEnrolment = async (enrolment: MfaEnrolment) => {
    const qrDataUrl = await QRCode.toDataURL(enrolment.provisioning_uri, {
      margin: 1,
      width: 192,
      errorCorrectionLevel: 'M',
    });
    setPhase({ kind: 'scan', enrolment, qrDataUrl });
  };

  // Start the enrolment once there is a session (the ref keeps StrictMode from asking twice,
  // which would rotate the secret under the QR code the user is scanning). A mandatory setup
  // asks for the password first.
  useEffect(() => {
    if (!hasSession || mandatory || started.current) return;
    started.current = true;
    authApi
      .startMfaEnrolment()
      .then(showEnrolment)
      .catch((err: unknown) => setPhase({ kind: 'error', message: t(toUiError(err).messageKey) }));
  }, [hasSession, mandatory, t]);

  const onPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) {
      setPasswordError(t('mfaEnrol.passwordRequired'));
      passwordRef.current?.focus();
      return;
    }
    setPasswordError(undefined);
    setFormError(null);
    setSubmitting(true);
    try {
      await showEnrolment(await authApi.startMfaEnrolment(password));
      setPassword('');
    } catch (err) {
      if (isStatus(err, 403, 422)) {
        setPasswordError(t('mfaEnrol.passwordWrong'));
        passwordRef.current?.select();
      } else if (isStatus(err, 429)) setFormError(tooManyAttemptsMessage(err, t));
      else setFormError(t(toUiError(err).messageKey));
    } finally {
      setSubmitting(false);
    }
  };

  const onVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = code.replace(/\s+/g, '');
    if (!cleaned) {
      setFieldError(t('mfaEnrol.codeRequired'));
      codeRef.current?.focus();
      return;
    }
    setFieldError(undefined);
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await authApi.confirmMfaEnrolment(cleaned);
      setPhase({ kind: 'recovery', codes: result.recovery_codes });
    } catch (err) {
      if (isStatus(err, 401, 422)) {
        setFormError(t('mfaEnrol.invalidCode'));
        codeRef.current?.select();
      } else if (isStatus(err, 429)) setFormError(tooManyAttemptsMessage(err, t));
      else setFormError(t(toUiError(err).messageKey));
    } finally {
      setSubmitting(false);
    }
  };

  const onContinue = async () => {
    setSubmitting(true);
    await auth.refresh();
    router.replace(next);
  };

  const onSignOut = async () => {
    await auth.signOut();
    router.replace(routes.loginWith({ reason: 'signed_out' }));
  };

  const copy = async (text: string) => {
    if (await copyText(text)) toast({ variant: 'success', title: t('mfaEnrol.copied') });
  };

  return (
    <AuthLayout>
      {(phase.kind === 'loading' && !mandatory) || !hasSession ? (
        <AuthCard title={t('mfaEnrol.title')} wide>
          <div role="status" className="flex flex-col gap-3">
            <Skeleton className="size-48" />
            <Skeleton className="h-9 w-full" />
            <span className="sr-only">{t('mfaEnrol.preparing')}</span>
          </div>
        </AuthCard>
      ) : null}

      {phase.kind === 'loading' && mandatory && hasSession ? (
        <AuthCard title={t('mfaEnrol.title')} description={t('mfaEnrol.passwordDescription')}>
          <form onSubmit={onPassword} noValidate className="flex flex-col gap-4">
            <Field label={t('mfaEnrol.password')} required error={passwordError}>
              {(control) => (
                <Input
                  ref={passwordRef}
                  name="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  {...control}
                />
              )}
            </Field>
            <FormError message={formError} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" loading={submitting}>
                {t('mfaEnrol.passwordContinue')}
              </Button>
              <Button variant="ghost" onClick={() => void onSignOut()}>
                {t('mfaEnrol.signOut')}
              </Button>
            </div>
          </form>
        </AuthCard>
      ) : null}

      {phase.kind === 'error' ? (
        <AuthCard title={t('mfaEnrol.title')} wide focusHeading>
          <FormError message={`${t('mfaEnrol.startFailed')} ${phase.message}`} />
          <Button variant="secondary" onClick={() => router.replace(routes.dashboard)}>
            {t('access.goHome')}
          </Button>
        </AuthCard>
      ) : null}

      {phase.kind === 'scan' && hasSession ? (
        <AuthCard title={t('mfaEnrol.title')} description={t('mfaEnrol.description')} wide>
          {mandatory ? <Banner tone="info">{t('mfaEnrol.requiredNotice')}</Banner> : null}
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            {/* A QR code needs dark modules on a light background in every theme. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL, nothing to optimise */}
            <img
              src={phase.qrDataUrl}
              alt={t('mfaEnrol.qrAlt')}
              width={192}
              height={192}
              className="rounded-md border border-border bg-white"
            />
            <div className="flex min-w-0 flex-col gap-2">
              <h2 className="text-base font-semibold">{t('mfaEnrol.manualHeading')}</h2>
              <p className="text-sm text-muted">{t('mfaEnrol.manualDescription')}</p>
              <p className="flex flex-wrap items-center gap-2">
                <span className="sr-only">{t('mfaEnrol.secretLabel')}:</span>
                <code
                  data-testid="mfa-secret"
                  className="rounded-md bg-sunken px-2 py-1 font-tag text-base [overflow-wrap:anywhere]"
                >
                  {groupSecret(phase.enrolment.secret)}
                </code>
                <Button size="sm" onClick={() => void copy(phase.enrolment.secret)}>
                  <Copy aria-hidden className="size-4" />
                  {t('mfaEnrol.copy')}
                </Button>
              </p>
            </div>
          </div>
          <form onSubmit={onVerify} noValidate className="flex flex-col gap-4">
            <Field label={t('mfaEnrol.code')} required error={fieldError}>
              {(control) => (
                <Input
                  ref={codeRef}
                  name="code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  spellCheck={false}
                  className="h-12 ps-[calc(0.75rem+0.5em)] text-center font-tag text-2xl tracking-[0.5em] sm:text-2xl"
                  {...control}
                />
              )}
            </Field>
            <FormError message={formError} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" loading={submitting}>
                {t('mfaEnrol.verify')}
              </Button>
              {mandatory ? (
                <Button variant="ghost" onClick={() => void onSignOut()}>
                  {t('mfaEnrol.signOut')}
                </Button>
              ) : null}
            </div>
          </form>
        </AuthCard>
      ) : null}

      {phase.kind === 'recovery' ? (
        <AuthCard
          title={t('mfaEnrol.recoveryTitle')}
          description={t('mfaEnrol.recoveryDescription')}
          wide
          focusHeading
        >
          <RecoveryCodes codes={phase.codes} saved={saved} onSavedChange={setSaved} />
          <Button
            variant="primary"
            disabled={!saved}
            loading={submitting}
            onClick={() => void onContinue()}
          >
            {t('mfaEnrol.continue')}
          </Button>
        </AuthCard>
      ) : null}
    </AuthLayout>
  );
}
