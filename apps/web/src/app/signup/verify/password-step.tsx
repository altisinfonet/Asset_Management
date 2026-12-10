'use client';

import { useRef, useState, type FormEvent } from 'react';
import { AuthCard, AuthCardFooter, authLinkClass } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { PasswordField } from '@/components/auth/password-field';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { isStatus, MIN_PASSWORD_LENGTH, passwordFieldError } from '@/lib/auth/messages';
import { signupApi, type CreateOrganisationStep } from '@/lib/plan/api';

/**
 * The link's step, before "Create your organisation" (ED-78, 2026-12-09): the person enters the
 * password they chose at sign-up, or sets a new one ("Forgot the password you chose? Set a new
 * one"). Anybody can sign up with anybody's email, so the password a sign-up holds becomes the
 * login's only when the holder of the link (the mailbox) confirms it. Only here, never after
 * signing in (the password was just proven there).
 */
export function PasswordStep({
  token,
  step,
  mode,
  onMode,
  onDone,
  onGone,
}: {
  token: string;
  step: CreateOrganisationStep;
  mode: 'confirm' | 'new';
  onMode: (mode: 'confirm' | 'new') => void;
  onDone: (step: CreateOrganisationStep) => void;
  /** A link that died meanwhile: true when the page took it. */
  onGone: (err: unknown) => boolean;
}) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<{ message: string; requestId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const switchTo = (next: 'confirm' | 'new') => {
    setPassword('');
    setError(undefined);
    setFormError(null);
    onMode(next);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mode === 'new' && password.length < MIN_PASSWORD_LENGTH) {
      setError(t('password.tooShort', { min: MIN_PASSWORD_LENGTH }));
      inputRef.current?.focus();
      return;
    }
    if (!password) {
      setError(t('login.errors.passwordRequired'));
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    setFormError(null);
    try {
      onDone(
        mode === 'confirm'
          ? await signupApi.confirmPassword(token, password)
          : await signupApi.newPassword(token, password),
      );
    } catch (err) {
      if (onGone(err)) return;
      const ui = toUiError(err);
      if (isStatus(err, 429)) setFormError({ message: t('signup.linkPassword.tooMany') });
      else if (isStatus(err, 422)) {
        setError(
          mode === 'confirm'
            ? t('signup.linkPassword.incorrect')
            : (passwordFieldError(err) ?? t('error.validation')),
        );
        inputRef.current?.focus();
      } else setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard
      key={mode}
      title={
        mode === 'confirm' ? t('signup.linkPassword.title') : t('signup.linkPassword.newTitle')
      }
      description={
        mode === 'confirm'
          ? t('signup.linkPassword.description', { email: step.email })
          : t('signup.linkPassword.newDescription', { email: step.email })
      }
      focusHeading
    >
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <PasswordField
          label={
            mode === 'confirm' ? t('signup.linkPassword.label') : t('signup.linkPassword.newLabel')
          }
          name="password"
          autoComplete={mode === 'confirm' ? 'current-password' : 'new-password'}
          value={password}
          onChange={setPassword}
          error={error}
          inputRef={inputRef}
          hint={mode === 'new' ? t('password.hint', { min: MIN_PASSWORD_LENGTH }) : undefined}
        />
        <FormError message={formError?.message} requestId={formError?.requestId} />
        <Button type="submit" variant="primary" loading={busy}>
          {mode === 'confirm'
            ? t('signup.linkPassword.submit')
            : t('signup.linkPassword.newSubmit')}
        </Button>
      </form>
      <AuthCardFooter>
        <button
          type="button"
          className={authLinkClass}
          onClick={() => switchTo(mode === 'confirm' ? 'new' : 'confirm')}
        >
          {mode === 'confirm' ? t('signup.linkPassword.forgot') : t('signup.linkPassword.back')}
        </button>
      </AuthCardFooter>
    </AuthCard>
  );
}
