'use client';

import { DirectionProvider } from '@radix-ui/react-direction';
import { QueryClientProvider } from '@tanstack/react-query';
import { languageDirection, validateWithoutEval } from '@assettracker/schemas';
import { useEffect, useState, type ReactNode } from 'react';
import { DocumentLanguage, I18nProvider } from '@/i18n';
import { sessionRegional, useAnonymousRegional } from '@/lib/languages';
import { sessionZones } from '@/lib/time-zone';
import { AuthProvider, useAuth } from '@/lib/auth/auth-context';
import { PublicSettingsProvider } from '@/lib/public-settings';
import { createQueryClient } from '@/lib/query-client';
import { ThemeProvider } from '@/lib/theme';
import { ErrorReporting } from '@/components/error-reporting';
import { MockBoundary } from '@/components/mock-boundary';
import { ToastProvider } from '@/components/ui/toast';

// SR-16: no `new Function` under the app's Content Security Policy (before any schema validates)
validateWithoutEval();

/**
 * Client providers for the whole app: theme, i18n (English only for now), toasts, the optional
 * mock API (dev and e2e builds only), the auth state (`/v1/auth/me` bootstrap) and the query cache
 * for registry data.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  return (
    <ThemeProvider>
      <ErrorReporting />
      <I18nProvider locale="en">
        <ToastProvider>
          <MockBoundary>
            <QueryClientProvider client={queryClient}>
              <AuthProvider>
                <ForgetDataOnSignOut queryClient={queryClient} />
                <PublicSettingsProvider>
                  <SessionI18n>{children}</SessionI18n>
                </PublicSettingsProvider>
              </AuthProvider>
            </QueryClientProvider>
          </MockBoundary>
        </ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

/**
 * ED-84: times are shown in the signed-in person's effective zone (their own, else the organisation's), not the
 * browser's; before sign-in, the browser's. ED-87: texts in the person's effective language and dates and numbers in
 * their effective regional format (`Me`); before sign-in, the language chosen on the sign-in page or the browser's.
 */
export function SessionI18n({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  // the list of languages is read only while nobody is signed in (`Me` decides afterwards)
  const anonymous = useAnonymousRegional(!me);
  const regional = me ? sessionRegional(me) : anonymous;
  return (
    <I18nProvider
      locale={regional.locale}
      language={regional.language}
      timeZone={me ? sessionZones(me).effective : undefined}
    >
      <DocumentLanguage language={regional.language} />
      {/* step 3 of plan decision 37: Radix menus, selects, tabs and tooltips follow the language's direction */}
      <DirectionProvider dir={languageDirection(regional.language)}>{children}</DirectionProvider>
    </I18nProvider>
  );
}

/** Cached registry data belongs to a session: drop it when the user signs out or is signed out. */
function ForgetDataOnSignOut({
  queryClient,
}: {
  queryClient: ReturnType<typeof createQueryClient>;
}) {
  const { state } = useAuth();
  const anonymous = state.status === 'anonymous';
  useEffect(() => {
    if (anonymous) queryClient.clear();
  }, [anonymous, queryClient]);
  return null;
}
