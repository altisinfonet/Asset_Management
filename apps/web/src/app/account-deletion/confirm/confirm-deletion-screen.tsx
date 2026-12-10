'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useI18n } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { errorCode, isStatus, tooManyAttemptsMessage } from '@/lib/auth/messages';
import { routes } from '@/lib/routes';

type Outcome =
  | { kind: 'ask' }
  | { kind: 'code' }
  | { kind: 'done'; name: string; eraseAfter: string }
  | { kind: 'invalid' }
  | { kind: 'expired' }
  | { kind: 'last-admin' };

/**
 * The link mailed for "all my logins" (M6-MOBL-02, ED-80): `/account-deletion/confirm?token=...` deletes the
 * person's login in one more organisation. Public; nothing happens until the button. When that login has two-step
 * verification, the API answers `mfa_required` and its own code (or a recovery code) is asked.
 */
export function ConfirmDeletionScreen() {
  const { t, formatDate } = useI18n();
  const token = useSearchParams().get('token');
  const [outcome, setOutcome] = useState<Outcome>(token ? { kind: 'ask' } : { kind: 'invalid' });
  const [method, setMethod] = useState<'totp' | 'recovery_code'>('totp');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const send = async (withCode: boolean) => {
    if (!token) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await authApi.confirmAccountDeletion({
        token,
        ...(withCode ? { method, code: code.trim() } : {}),
      });
      if (result.status === 'mfa_required') {
        setOutcome({ kind: 'code' });
      } else {
        setOutcome({
          kind: 'done',
          name: result.organisation?.name ?? '',
          eraseAfter: result.erase_after ?? '',
        });
      }
    } catch (err) {
      const problemCode = errorCode(err);
      if (problemCode === 'mfa-invalid-code') {
        setCodeError(t('accountDeletion.confirmLink.codeWrong'));
        codeRef.current?.focus();
      } else if (problemCode === 'last-administrator') setOutcome({ kind: 'last-admin' });
      else if (isStatus(err, 410)) setOutcome({ kind: 'expired' });
      else if (isStatus(err, 404)) setOutcome({ kind: 'invalid' });
      else if (isStatus(err, 429)) setFormError(tooManyAttemptsMessage(err, t));
      else setFormError(t(toUiError(err).messageKey));
    } finally {
      setSubmitting(false);
    }
  };

  const onCode = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!code.trim()) {
      setCodeError(t('accountDeletion.totpRequired'));
      codeRef.current?.focus();
      return;
    }
    setCodeError(undefined);
    void send(true);
  };

  return (
    <AuthLayout>
      {outcome.kind === 'ask' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.title')}
          description={t('accountDeletion.confirmLink.description')}
        >
          <FormError message={formError} />
          <Button variant="danger" loading={submitting} onClick={() => void send(false)}>
            {t('accountDeletion.confirmLink.submit')}
          </Button>
        </AuthCard>
      ) : null}

      {outcome.kind === 'code' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.codeTitle')}
          description={t('accountDeletion.confirmLink.codeDescription')}
          focusHeading
        >
          <form onSubmit={onCode} noValidate className="flex flex-col gap-4">
            <Select
              aria-label={t('accountDeletion.confirmLink.codeLabel')}
              value={method}
              onValueChange={(v) => setMethod(v as 'totp' | 'recovery_code')}
              options={[
                { value: 'totp', label: t('accountDeletion.confirmLink.methodTotp') },
                { value: 'recovery_code', label: t('accountDeletion.confirmLink.methodRecovery') },
              ]}
            />
            <Field label={t('accountDeletion.confirmLink.codeLabel')} error={codeError} required>
              {(control) => (
                <Input
                  ref={codeRef}
                  name="code"
                  autoComplete="one-time-code"
                  inputMode={method === 'totp' ? 'numeric' : 'text'}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="font-tag"
                  {...control}
                />
              )}
            </Field>
            <FormError message={formError} />
            <Button type="submit" variant="danger" loading={submitting}>
              {t('accountDeletion.confirmLink.submit')}
            </Button>
          </form>
        </AuthCard>
      ) : null}

      {outcome.kind === 'done' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.doneTitle', { name: outcome.name })}
          description={t('accountDeletion.confirmLink.doneDescription', {
            date: outcome.eraseAfter ? formatDate(outcome.eraseAfter) : '',
          })}
          focusHeading
        >
          <Button asChild>
            <Link href={routes.deleteAccountInfo}>{t('accountDeletion.done.info')}</Link>
          </Button>
        </AuthCard>
      ) : null}

      {outcome.kind === 'last-admin' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.lastAdminTitle')}
          description={t('accountDeletion.confirmLink.lastAdminDescription')}
          focusHeading
        />
      ) : null}
      {outcome.kind === 'invalid' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.invalidTitle')}
          description={t('accountDeletion.confirmLink.invalidDescription')}
          focusHeading
        />
      ) : null}
      {outcome.kind === 'expired' ? (
        <AuthCard
          title={t('accountDeletion.confirmLink.expiredTitle')}
          description={t('accountDeletion.confirmLink.expiredDescription')}
          focusHeading
        />
      ) : null}
    </AuthLayout>
  );
}
