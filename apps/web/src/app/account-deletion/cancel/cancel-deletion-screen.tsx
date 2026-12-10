'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { AuthCard, AuthLayout } from '@/components/auth/auth-layout';
import { FormError } from '@/components/auth/form-error';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { toUiError } from '@/lib/api';
import { authApi } from '@/lib/auth/auth-api';
import { isStatus, tooManyAttemptsMessage } from '@/lib/auth/messages';
import { routes } from '@/lib/routes';

type Outcome =
  { kind: 'ask' } | { kind: 'done'; name: string } | { kind: 'invalid' } | { kind: 'expired' };

/**
 * The cancel link of a person's own account deletion (M6-MOBL-02, ED-80): `/account-deletion/cancel?token=...`.
 * Public; nothing happens until the button. Afterwards the person signs in as before.
 */
export function CancelDeletionScreen() {
  const t = useT();
  const token = useSearchParams().get('token');
  const [outcome, setOutcome] = useState<Outcome>(token ? { kind: 'ask' } : { kind: 'invalid' });
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const cancel = async () => {
    if (!token) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await authApi.cancelAccountDeletion(token);
      setOutcome({ kind: 'done', name: result.organisation.name });
    } catch (err) {
      if (isStatus(err, 410)) setOutcome({ kind: 'expired' });
      else if (isStatus(err, 404)) setOutcome({ kind: 'invalid' });
      else if (isStatus(err, 429)) setFormError(tooManyAttemptsMessage(err, t));
      else setFormError(t(toUiError(err).messageKey));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      {outcome.kind === 'ask' ? (
        <AuthCard
          title={t('accountDeletion.cancelLink.title')}
          description={t('accountDeletion.cancelLink.description')}
        >
          <FormError message={formError} />
          <Button variant="primary" loading={submitting} onClick={() => void cancel()}>
            {t('accountDeletion.cancelLink.submit')}
          </Button>
        </AuthCard>
      ) : null}
      {outcome.kind === 'done' ? (
        <AuthCard
          title={t('accountDeletion.cancelLink.doneTitle', { name: outcome.name })}
          description={t('accountDeletion.cancelLink.doneDescription')}
          focusHeading
        >
          <Button asChild variant="primary">
            <Link href={routes.login}>{t('accountDeletion.cancelLink.signIn')}</Link>
          </Button>
        </AuthCard>
      ) : null}
      {outcome.kind === 'invalid' ? (
        <AuthCard
          title={t('accountDeletion.cancelLink.invalidTitle')}
          description={t('accountDeletion.cancelLink.invalidDescription')}
          focusHeading
        />
      ) : null}
      {outcome.kind === 'expired' ? (
        <AuthCard
          title={t('accountDeletion.cancelLink.expiredTitle')}
          description={t('accountDeletion.cancelLink.expiredDescription')}
          focusHeading
        />
      ) : null}
    </AuthLayout>
  );
}
