'use client';

import { TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { PageTitle } from '@/components/page-title';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useT } from '@/i18n';
import { reportError } from '@/lib/error-reporting';

/**
 * The app's error boundary (Next.js `error.tsx`): a screen that failed to render shows this instead of a blank
 * page, and the error goes to error tracking (M6-MON-01; a no-op when it is off). Inside the root layout, so the
 * providers (language, theme) still apply.
 */
export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  const t = useT();
  useEffect(() => {
    reportError(error, 'error-boundary');
  }, [error]);
  return (
    <main className="flex min-h-screen items-center justify-center" data-testid="app-error">
      <PageTitle title={t('error.unknown')} />
      <EmptyState
        headingLevel="h1"
        icon={TriangleAlert}
        title={t('error.unknown')}
        description={t('error.server')}
        actions={
          <Button type="button" variant="primary" onClick={reset}>
            {t('common.retry')}
          </Button>
        }
      />
    </main>
  );
}
