'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthCard, AuthCardFooter, AuthLayout, authLinkClass } from '@/components/auth/auth-layout';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { routes } from '@/lib/routes';

/**
 * "Your account is being deleted" (M6-MOBL-02, ED-80): where the browser lands after Delete my account. Public (the
 * session ended with the deletion); `?erase=YYYY-MM-DD` is the erasure date and `?others=N` the number of
 * confirmation links mailed for "all my logins". Nothing here is read from the API.
 */
export function AccountDeletedScreen() {
  const { t, formatDate } = useI18n();
  const params = useSearchParams();
  const erase = params.get('erase');
  const others = Number(params.get('others') ?? 0);
  const date = erase && /^\d{4}-\d{2}-\d{2}$/.test(erase) ? formatDate(`${erase}T12:00:00Z`) : null;
  return (
    <AuthLayout>
      <AuthCard
        title={t('accountDeletion.done.title')}
        description={
          date ? t('accountDeletion.done.description', { date }) : t('accountDeletion.done.noDate')
        }
      >
        {Number.isInteger(others) && others > 0 ? (
          <p className="text-base text-muted">
            {t('accountDeletion.done.others', { count: others })}
          </p>
        ) : null}
        <Button asChild variant="primary">
          <Link href={routes.login}>{t('accountDeletion.done.signIn')}</Link>
        </Button>
        <AuthCardFooter>
          <Link href={routes.deleteAccountInfo} className={authLinkClass}>
            {t('accountDeletion.done.info')}
          </Link>
        </AuthCardFooter>
      </AuthCard>
    </AuthLayout>
  );
}
