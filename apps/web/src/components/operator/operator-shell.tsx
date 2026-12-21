'use client';

import { LogOut, Menu, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { SidebarCollapseButton, SidebarNav } from '@/components/app-shell/sidebar';
import { ThemeToggle } from '@/components/app-shell/theme-toggle';
import { LogoImage, useServiceLogo } from '@/components/service-logo';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';
import { useOperatorSession } from '@/lib/operator/session';
import { routes } from '@/lib/routes';
import { OPERATOR_NAV_ITEMS } from './operator-nav';

/** This browser's choice: the full side panel or the icon rail (no choice yet: the rail below 1280 px). */
const SIDEBAR_KEY = 'at-operator-sidebar';

/** The sign-in URL for an operator who has no session (with why, when it just ended). */
export function operatorLoginUrl(reason?: 'signed_out' | 'expired'): string {
  return reason ? `${routes.operatorLogin}?reason=${reason}` : routes.operatorLogin;
}

/**
 * The operator's logo (else the console's mark) and the console's name on top of the side panel; the name for screen
 * readers only on the rail (founder 2026-12-21).
 */
function ConsoleBrand({ collapsed = false }: { collapsed?: boolean }) {
  const t = useT();
  const logo = useServiceLogo(collapsed);
  return (
    <div
      className={cn('flex min-h-16 items-center gap-3 px-4', collapsed && 'justify-center px-2')}
    >
      {logo ? (
        <LogoImage
          logo={logo}
          className={cn('max-h-8 shrink-0', collapsed ? 'max-w-full' : 'max-w-24')}
        />
      ) : (
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-on"
        >
          <ShieldCheck className="size-[18px]" />
        </span>
      )}
      <span className={collapsed ? 'sr-only' : 'min-w-0 text-base font-semibold'}>
        {t('operator.consoleName')}
      </span>
    </div>
  );
}

/**
 * Frame of the signed-in operator console (M4-TOPS-01): the sections in a side panel like the app's
 * (founder 2026-12-21; a menu button and a drawer below 1024 px) and a header with the signed-in
 * operator and Sign out. It never uses the tenant app shell or its session.
 * Without an operator session it goes to the operator sign-in.
 */
export function OperatorShell({ children }: { children: ReactNode }) {
  const t = useT();
  const router = useRouter();
  const { state, refresh, signOut } = useOperatorSession();
  const [signingOut, setSigningOut] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from localStorage
      setCollapsed(
        saved ? saved === 'collapsed' : !window.matchMedia('(min-width: 1280px)').matches,
      );
    } catch {
      // storage blocked: the full side panel
    }
  }, []);
  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      // storage blocked: the choice lasts until the page is left
    }
  };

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

  const identity = t('operator.signedInAs', {
    name: state.operator.display_name || state.operator.email,
  });

  return (
    <div
      className="min-h-dvh lg:grid lg:grid-cols-[var(--sidebar-w)_minmax(0,1fr)]"
      style={
        {
          '--sidebar-w': collapsed ? 'var(--size-sidebar-collapsed)' : 'var(--size-sidebar)',
        } as CSSProperties
      }
    >
      <a
        href="#main"
        className="sr-only z-(--z-toast) rounded-md bg-primary px-3 py-2 text-primary-on focus:not-sr-only focus:fixed focus:top-2 focus:start-2"
      >
        {t('common.skipToContent')}
      </a>

      <aside className="sidebar-scope sticky top-0 hidden h-dvh flex-col lg:flex">
        <ConsoleBrand collapsed={collapsed} />
        <div className="flex-1 overflow-y-auto py-3">
          <SidebarNav
            label={t('operator.nav.label')}
            items={OPERATOR_NAV_ITEMS}
            collapsed={collapsed}
          />
        </div>
        <div
          className={cn(
            'flex flex-col border-t border-border p-3',
            collapsed ? 'items-center px-2' : 'items-end',
          )}
        >
          <SidebarCollapseButton collapsed={collapsed} onToggle={toggleCollapsed} />
        </div>
      </aside>

      <Drawer open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DrawerContent side="start" className="sidebar-scope w-(--size-sidebar)">
          <DrawerTitle className="sr-only">{t('operator.nav.label')}</DrawerTitle>
          <DrawerDescription className="sr-only">{t('nav.openNavigation')}</DrawerDescription>
          <ConsoleBrand />
          <div className="flex-1 overflow-y-auto py-2">
            <SidebarNav
              label={t('operator.nav.label')}
              items={OPERATOR_NAV_ITEMS}
              onNavigate={() => setMobileNavOpen(false)}
            />
          </div>
        </DrawerContent>
      </Drawer>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-(--z-sticky) flex min-h-14 items-center gap-2 border-b border-border bg-surface px-3 sm:px-4 lg:px-6">
          <IconButton
            icon={Menu}
            label={t('nav.openNavigation')}
            className="lg:hidden"
            onClick={() => setMobileNavOpen(true)}
          />
          <div className="flex-1" />
          <span
            className="min-w-0 truncate text-sm text-muted"
            title={identity}
            data-testid="operator-identity"
          >
            {identity}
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
    </div>
  );
}
