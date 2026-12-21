'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { tooManyAttemptsMessage, type DescribedError } from '@/lib/auth/messages';
import { operatorApi, toOperatorError } from '@/lib/operator/api';
import { useOperatorSession } from '@/lib/operator/session';
import { routes } from '@/lib/routes';

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Operator sign-in (M4-TOPS-01): email, password and the authenticator code in one form, because
 * an operator account always has MFA. Any wrong value is the same `401` and the same sentence here;
 * a `429` says how long to wait; a `404` means the console is not enabled on this server.
 */
export function OperatorLoginScreen() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const session = useOperatorSession();
  const reason = params.get('reason');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string; code?: string }>({});
  const [formError, setFormError] = useState<DescribedError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const status = session.state.status;
  useEffect(() => {
    if (status === 'authenticated') router.replace(routes.operator);
  }, [status, router]);

  const disabled = status === 'disabled';
  const reasonMessage =
    reason === 'signed_out'
      ? t('operator.signedOut')
      : reason === 'expired'
        ? t('operator.sessionEnded')
        : null;

  const signIn = async () => {
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await operatorApi.login({ email: email.trim(), password, code });
      session.signedIn(result);
      // the effect above leaves this screen; stay busy until then
    } catch (err) {
      const ui = toOperatorError(err);
      if (ui.status === 401 || ui.status === 422) {
        setFormError({ message: t('operator.login.errors.invalidCredentials') });
        setCode('');
      } else if (ui.status === 429) {
        setFormError({ message: tooManyAttemptsMessage(err, t), requestId: ui.requestId });
      } else if (ui.status === 404) {
        setFormError({ message: t('operator.login.errors.disabled') });
      } else {
        setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
      }
      setSubmitting(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!email.trim()) found.email = t('operator.login.errors.emailRequired');
    else if (!EMAIL_SHAPE.test(email.trim())) found.email = t('operator.login.errors.emailInvalid');
    if (!password) found.password = t('operator.login.errors.passwordRequired');
    if (!/^\d{6}$/.test(code)) found.code = t('operator.login.errors.codeRequired');
    setErrors(found);
    if (found.email) emailRef.current?.focus();
    else if (found.password) passwordRef.current?.focus();
    else if (found.code) codeRef.current?.focus();
    else void signIn();
  };

  return (
    <AuthLayout productMark>
      <AuthCard title={t('operator.login.title')} description={t('operator.login.description')}>
        {disabled ? (
          <Banner tone="warning">{t('operator.login.errors.disabled')}</Banner>
        ) : reasonMessage && !formError ? (
          <Banner tone="info">{reasonMessage}</Banner>
        ) : null}
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field label={t('operator.login.email')} required error={errors.email}>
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
            label={t('operator.login.password')}
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            error={errors.password}
            inputRef={passwordRef}
          />
          <Field
            label={t('operator.login.code')}
            hint={t('operator.login.codeHint')}
            required
            error={errors.code}
          >
            {(control) => (
              <Input
                ref={codeRef}
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="font-tag tracking-widest"
                value={code}
                // a pasted "123 456" or "123-456" keeps only its digits
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                {...control}
              />
            )}
          </Field>
          <FormError message={formError?.message} requestId={formError?.requestId} />
          <Button type="submit" variant="primary" loading={submitting} className="mt-1">
            {t('operator.login.submit')}
          </Button>
        </form>
      </AuthCard>
    </AuthLayout>
  );
}
