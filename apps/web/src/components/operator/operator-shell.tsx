'use client';

import { LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ThemeToggle } from '@/components/app-shell/theme-toggle';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';
import { useOperatorSession } from '@/lib/operator/session';
import { routes } from '@/lib/routes';

/** `/operator/audit/` and `/operator/audit` are the same page (trailingSlash export). */
const samePath = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** The sign-in URL for an operator who has no session (with why, when it just ended). */
export function operatorLoginUrl(reason?: 'signed_out' | 'expired'): string {
  return reason ? `${routes.operatorLogin}?reason=${reason}` : routes.operatorLogin;
}

/**
 * Frame of the signed-in operator console (M4-TOPS-01): its own header (console name, the
 * sections, the signed-in operator, Sign out). It never uses the tenant app shell or its session.
 * Without an operator session it goes to the operator sign-in.
 */
export function OperatorShell({ children }: { children: ReactNode }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { state, refresh, signOut } = useOperatorSession();
  const [signingOut, setSigningOut] = useState(false);

  const status = state.status;
  const reason = state.status === 'anonymous' ? state.reason : undefined;
  useEffect(() => {
    if (status === 'anonymous' || status === 'disabled') router.replace(operatorLoginUrl(reason));
  }, [status, reason, router]);

  if (state.status === 'error') {
    return (
      <main id="main" className="mx-auto w-full max-w-xl p-6">
        <Banner
          tone="danger"
          action={<Button onClick={() => void refresh()}>{t('common.retry')}</Button>}
        >
          {t('operator.loadFailed')}
        </Banner>
      </main>
    );
  }
  if (state.status !== 'authenticated') {
    return (
      <p role="status" className="p-6 text-base text-muted">
        {t('operator.loading')}
      </p>
    );
  }

  const nav = [
    { href: routes.operator, label: t('operator.nav.organisations') },
    // M6-TOPS-01 (ED-78): sign-ups waiting for a second Free organisation, and the funnel
    { href: routes.operatorSignups, label: t('operatorPlan.signups.nav') },
    // ED-85: the payment providers and the routing rules
    { href: routes.operatorPaymentProviders, label: t('operatorPayments.nav') },
    // 0.8.0 (ED-88): the price list per currency and the currency of each paying country
    { href: routes.operatorPrices, label: t('operatorPrices.nav') },
    // ED-87: the languages customers may choose
    { href: routes.operatorLanguages, label: t('operatorLanguages.title') },
    // M6-TOPS-03 (ED-96): the busiest organisations and each one's usage and errors
    { href: routes.operatorUsage(), label: t('operatorUsage.nav') },
    // ED-83: the Contact support messages of every organisation
    { href: routes.operatorSupportRequests(), label: t('operatorSupportRequests.nav') },
    { href: routes.operatorAudit(), label: t('operator.nav.audit') },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-(--z-toast) rounded-md bg-primary px-3 py-2 text-primary-on focus:not-sr-only focus:fixed focus:top-2 focus:start-2"
      >
        {t('common.skipToContent')}
      </a>
      <header className="sticky top-0 z-(--z-sticky) flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2 lg:px-6">
        <span className="flex items-center gap-2 font-semibold">
          <ShieldCheck aria-hidden className="size-5 text-primary-text" />
          {t('operator.consoleName')}
        </span>
        <nav aria-label={t('operator.nav.label')}>
          <ul className="flex flex-wrap items-center gap-1">
            {nav.map((item) => {
              const current = samePath(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-(--size-control-dense) items-center rounded-md px-3 text-base font-medium hover:bg-sunken',
                      current ? 'bg-primary-subtle text-primary-text' : 'text-text',
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex-1" />
        <span className="text-sm text-muted" data-testid="operator-identity">
          {t('operator.signedInAs', {
            name: state.operator.display_name || state.operator.email,
          })}
        </span>
        <ThemeToggle />
        <Button
          size="sm"
          loading={signingOut}
          onClick={() => {
            setSigningOut(true);
            void signOut();
          }}
        >
          <LogOut aria-hidden className="size-4" />
          {t('operator.signOut')}
        </Button>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none lg:px-6">
        <div className="mx-auto w-full max-w-(--size-content-max)">{children}</div>
      </main>
    </div>
  );
}
