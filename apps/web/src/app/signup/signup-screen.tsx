'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthCard, AuthCardFooter, AuthLayout, authLinkClass } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { errorCode, isStatus, MIN_PASSWORD_LENGTH, passwordFieldError } from '@/lib/auth/messages';
import { signupApi } from '@/lib/plan/api';
import { EMAIL_SHAPE } from '@/lib/plan/signup';
import { routes } from '@/lib/routes';

type Load =
  | { kind: 'loading' }
  | { kind: 'open'; formToken: string }
  | { kind: 'closed' }
  | { kind: 'error' }
  | { kind: 'sent'; email: string };

type FieldKey = 'display_name' | 'email' | 'password';
const ORDER: FieldKey[] = ['display_name', 'email', 'password'];

/**
 * Public sign-up (`/signup`, M6-TOPS-01, ED-78 and its amendment of 2026-12-09): the person's own
 * details only (name, work email, password); the organisation comes after the email is verified (the
 * link opens "Create your organisation"). Nothing is created until then: the answer is always "Check
 * your email" (it never says whether the address has an account), with Send again. A field people
 * never see (`website`) and the form token of `GET /v1/signup` (a signed time: a form sent back within
 * seconds is a robot's) are the abuse checks; no third-party CAPTCHA.
 *
 * `resume` (`/signup/resume`, "Finish creating your organisation" on the sign-in page): only the email;
 * a new link to the step left unfinished (the same answer whether or not one waits).
 */
export function SignupScreen({ mode = 'signup' }: { mode?: 'signup' | 'resume' }) {
  const t = useT();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [values, setValues] = useState({
    display_name: '',
    email: '',
    password: '',
    website: '',
  });
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    signupApi
      .status(controller.signal)
      .then((status) =>
        setLoad(
          status.enabled && status.form_token
            ? { kind: 'open', formToken: status.form_token }
            : { kind: 'closed' },
        ),
      )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad(errorCode(err) === 'signup-disabled' ? { kind: 'closed' } : { kind: 'error' });
      });
    return () => controller.abort();
  }, []);

  const set = (field: keyof typeof values, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = ORDER.find((f) => found[f]);
    // the fields carry their API names, so the first wrong one is found by name
    if (first) document.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (load.kind !== 'open') return;
    const found: Partial<Record<FieldKey, string>> = {};
    const email = values.email.trim();
    if (mode === 'signup' && !values.display_name.trim()) {
      found.display_name = t('signup.errors.nameRequired');
    }
    if (!email) found.email = t('signup.errors.emailRequired');
    else if (!EMAIL_SHAPE.test(email)) found.email = t('signup.errors.emailInvalid');
    if (mode === 'signup' && values.password.length < MIN_PASSWORD_LENGTH) {
      found.password = t('password.tooShort', { min: MIN_PASSWORD_LENGTH });
    }
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return focusFirst(found);

    setSubmitting(true);
    try {
      const accepted =
        mode === 'resume'
          ? await signupApi.resend(email)
          : await signupApi.signUp({
              display_name: values.display_name.trim(),
              email,
              password: values.password,
              form_token: load.formToken,
              website: values.website,
            });
      setLoad({ kind: 'sent', email: accepted.email || email });
    } catch (err) {
      if (errorCode(err) === 'signup-disabled') setLoad({ kind: 'closed' });
      else if (isStatus(err, 429)) setFormError({ message: t('signup.errors.tooMany') });
      else if (isStatus(err, 422)) {
        const ui = toUiError(err);
        const byField: Partial<Record<FieldKey, string>> = {};
        const password = passwordFieldError(err);
        if (password) byField.password = password;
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
    } finally {
      setSubmitting(false);
    }
  };

  const resend = async (email: string) => {
    setResending(true);
    setResent(false);
    setFormError(null);
    try {
      await signupApi.resend(email);
      setResent(true);
    } catch (err) {
      setFormError(
        isStatus(err, 429)
          ? { message: t('signup.errors.tooMany') }
          : { message: t(toUiError(err).messageKey), requestId: toUiError(err).requestId },
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout>
      {load.kind === 'loading' ? (
        <AuthCard title={t('signup.title')}>
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <span className="sr-only">{t('signup.loading')}</span>
          </div>
        </AuthCard>
      ) : null}

      {load.kind === 'closed' ? (
        <AuthCard title={t('signup.closedTitle')} description={t('signup.closed')} focusHeading>
          <Button asChild variant="secondary">
            <Link href={routes.login}>{t('signup.signIn')}</Link>
          </Button>
        </AuthCard>
      ) : null}

      {load.kind === 'error' ? (
        <AuthCard title={t('signup.title')} focusHeading>
          <FormError message={t('signup.loadFailed')} />
        </AuthCard>
      ) : null}

      {load.kind === 'sent' ? (
        <AuthCard
          title={t('signup.sent.title')}
          description={t('signup.sent.description', { email: load.email })}
          focusHeading
        >
          <p className="text-base text-muted">{t('signup.sent.notArrived')}</p>
          {resent ? <Banner tone="success">{t('signup.sent.resent')}</Banner> : null}
          <FormError message={formError?.message} requestId={formError?.requestId} />
          <Button loading={resending} onClick={() => void resend(load.email)}>
            {t('signup.sent.resend')}
          </Button>
          <AuthCardFooter>
            <Link href={routes.login} className={authLinkClass}>
              {t('signup.signIn')}
            </Link>
          </AuthCardFooter>
        </AuthCard>
      ) : null}

      {load.kind === 'open' && mode === 'resume' ? (
        <AuthCard title={t('signup.resume.title')} description={t('signup.resume.description')}>
          <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-4">
            <Field label={t('signup.email')} required error={errors.email}>
              {(control) => (
                <Input
                  type="email"
                  name="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={(e) => set('email', e.target.value)}
                  {...control}
                />
              )}
            </Field>
            <FormError message={formError?.message} requestId={formError?.requestId} />
            <Button type="submit" variant="primary" loading={submitting}>
              {t('signup.resume.submit')}
            </Button>
          </form>
          <AuthCardFooter>
            <Link href={routes.login} className={authLinkClass}>
              {t('signup.signIn')}
            </Link>
          </AuthCardFooter>
        </AuthCard>
      ) : null}

      {load.kind === 'open' && mode === 'signup' ? (
        <AuthCard title={t('signup.title')} description={t('signup.description')}>
          <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-4">
            <Field label={t('signup.name')} required error={errors.display_name}>
              {(control) => (
                <Input
                  name="display_name"
                  autoComplete="name"
                  value={values.display_name}
                  onChange={(e) => set('display_name', e.target.value)}
                  {...control}
                />
              )}
            </Field>
            <Field label={t('signup.email')} required error={errors.email}>
              {(control) => (
                <Input
                  type="email"
                  name="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={(e) => set('email', e.target.value)}
                  {...control}
                />
              )}
            </Field>
            <PasswordField
              label={t('signup.password')}
              name="password"
              autoComplete="new-password"
              value={values.password}
              onChange={(v) => set('password', v)}
              error={errors.password}
              hint={t('password.hint', { min: MIN_PASSWORD_LENGTH })}
            />
            {/* A field people never see or reach: a form that fills it in is taken as a robot's. */}
            <div aria-hidden className="absolute -left-[10000px] h-px w-px overflow-hidden">
              <label>
                {t('signup.website')}
                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={values.website}
                  onChange={(e) => set('website', e.target.value)}
                />
              </label>
            </div>
            <FormError message={formError?.message} requestId={formError?.requestId} />
            <Button type="submit" variant="primary" loading={submitting}>
              {t('signup.submit')}
            </Button>
          </form>
          <AuthCardFooter>
            <span className="text-sm text-muted">{t('signup.haveAccount')}</span>
            <Link href={routes.login} className={authLinkClass}>
              {t('signup.signIn')}
            </Link>
          </AuthCardFooter>
        </AuthCard>
      ) : null}
    </AuthLayout>
  );
}
