'use client';

import { UserRound } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { AuthCard, AuthCardFooter, authLinkClass } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useT } from '@/i18n';
import { authApi } from '@/lib/auth/auth-api';
import {
  errorCode,
  isStatus,
  tooManyAttemptsMessage,
  type DescribedError,
} from '@/lib/auth/messages';
import { toUiError } from '@/lib/api';
import type { MfaMethod } from '@/lib/auth/types';
import { cn } from '@/lib/cn';

/** Problem code of a 401 on `POST /v1/auth/mfa/verify` when the pending challenge timed out. PROPOSED. */
const CHALLENGE_EXPIRED = 'mfa-challenge-expired';

/** Digits in an authenticator (TOTP) code. */
const TOTP_LENGTH = 6;

/** An authenticator code as typed or pasted ("123 456", "123-456"): separators dropped, at most 6 characters. */
export function cleanTotp(value: string): string {
  return value.replace(/[\s-]+/g, '').slice(0, TOTP_LENGTH);
}

/**
 * MFA challenge (WEB-01 step 2): a 6-digit TOTP code, or a single-use recovery code. The code
 * field takes paste (WCAG 3.3.8), is announced with its label, and gets focus on each switch.
 * A complete 6-digit code is sent on its own (once per code entered); Verify does the same.
 */
export function MfaChallenge({
  challengeId,
  methods,
  email,
  onVerified,
  onExpired,
  onBack,
}: {
  challengeId: string;
  methods: MfaMethod[];
  /** The account that is signing in (typed on the password step). */
  email: string;
  onVerified: () => Promise<void>;
  onExpired: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [method, setMethod] = useState<'totp' | 'recovery_code'>('totp');
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<DescribedError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Guards against a second request while one is on its way (auto-submit plus Enter or Verify). */
  const inFlight = useRef(false);
  /** The last code sent automatically, so the same complete code is not sent twice by itself. */
  const autoSent = useRef<string | null>(null);
  const canUseRecovery = methods.includes('recovery_code');
  const recovery = method === 'recovery_code';

  useEffect(() => {
    inputRef.current?.focus();
  }, [method]);

  const verify = async (value: string) => {
    if (inFlight.current) return;
    const cleaned = recovery ? value.trim() : value.replace(/\s+/g, '');
    if (!cleaned) {
      setFieldError(t('login.mfa.codeRequired'));
      inputRef.current?.focus();
      return;
    }
    inFlight.current = true;
    setFieldError(undefined);
    setFormError(null);
    setSubmitting(true);
    try {
      const response = await authApi.verifyMfa({
        challenge_id: challengeId,
        method,
        code: cleaned,
      });
      if (response.status !== 'authenticated') throw new Error('unexpected MFA response');
      await onVerified();
    } catch (err) {
      inFlight.current = false;
      setSubmitting(false);
      if (isStatus(err, 401) && errorCode(err) === CHALLENGE_EXPIRED) {
        onExpired();
      } else if (isStatus(err, 401)) {
        setFormError({
          message: t(recovery ? 'login.mfa.invalidRecovery' : 'login.mfa.invalidCode'),
        });
        inputRef.current?.select();
      } else if (isStatus(err, 429)) {
        setFormError({ message: tooManyAttemptsMessage(err, t) });
      } else {
        const ui = toUiError(err);
        setFormError({ message: t(ui.messageKey), requestId: ui.requestId });
      }
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void verify(code);
  };

  /** New field value: an authenticator code is cleaned, and sent as soon as it is complete. */
  const update = (raw: string) => {
    if (recovery) {
      setCode(raw);
      return;
    }
    const next = cleanTotp(raw);
    setCode(next);
    if (next.length < TOTP_LENGTH) autoSent.current = null;
    else if (/^\d+$/.test(next) && next !== autoSent.current && !inFlight.current) {
      autoSent.current = next;
      void verify(next);
    }
  };

  // A pasted "123 456" would be cut to "123 45" by maxLength before it reaches onChange, so the
  // paste is cleaned first and inserted at the selection.
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (recovery || inFlight.current) return;
    event.preventDefault();
    const input = event.currentTarget;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const pasted = event.clipboardData.getData('text');
    update(input.value.slice(0, start) + pasted + input.value.slice(end));
  };

  // Enter while a code is being checked must not send it a second time.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && inFlight.current) event.preventDefault();
  };

  const switchMethod = () => {
    setMethod(recovery ? 'totp' : 'recovery_code');
    setCode('');
    autoSent.current = null;
    setFieldError(undefined);
    setFormError(null);
  };

  return (
    <AuthCard
      title={recovery ? t('login.mfa.recoveryTitle') : t('login.mfa.title')}
      description={recovery ? t('login.mfa.recoveryDescription') : t('login.mfa.description')}
    >
      <div className="flex items-center gap-3 rounded-lg border border-border bg-sunken px-3 py-2">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-text"
        >
          <UserRound className="size-4" />
        </span>
        <p className="flex min-w-0 flex-1 flex-col">
          <span className="text-xs text-muted">{t('login.mfa.signingInAs')}</span>
          <span data-testid="mfa-account" className="truncate text-sm font-medium" title={email}>
            {email}
          </span>
        </p>
        <button type="button" className={cn(authLinkClass, 'shrink-0')} onClick={onBack}>
          {t('login.mfa.notYou')}
        </button>
      </div>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label={recovery ? t('login.mfa.recoveryCode') : t('login.mfa.code')}
          required
          error={fieldError}
        >
          {(control) => (
            <Input
              ref={inputRef}
              name="code"
              value={code}
              onChange={(event) => update(event.target.value)}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              readOnly={submitting}
              autoComplete="one-time-code"
              inputMode={recovery ? 'text' : 'numeric'}
              maxLength={recovery ? 32 : TOTP_LENGTH}
              spellCheck={false}
              autoCapitalize="off"
              className={cn(
                'h-12 text-center font-tag read-only:bg-surface',
                recovery
                  ? 'text-lg tracking-wider sm:text-lg'
                  : 'pl-[calc(0.75rem+0.5em)] text-2xl tracking-[0.5em] sm:text-2xl',
              )}
              {...control}
            />
          )}
        </Field>
        <FormError message={formError?.message} requestId={formError?.requestId} />
        <Button type="submit" variant="primary" loading={submitting}>
          {t('login.mfa.verify')}
        </Button>
      </form>
      {canUseRecovery ? (
        <AuthCardFooter>
          <button type="button" className={authLinkClass} onClick={switchMethod}>
            {recovery ? t('login.mfa.useAuthenticator') : t('login.mfa.useRecovery')}
          </button>
        </AuthCardFooter>
      ) : null}
    </AuthCard>
  );
}
