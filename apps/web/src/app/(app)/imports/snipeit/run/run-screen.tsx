'use client';

import { useQuery } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { NewRun } from '@/components/snipeit/new-run';
import { RunView } from '@/components/snipeit/run-view';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';
import { routes } from '@/lib/routes';
import { snipeApi, snipeKeys } from '@/lib/snipeit/api';
import { pollRun } from '@/lib/snipeit/helpers';

/**
 * One Snipe-IT import (M5-SNIPE-04). Without `id` it is a new one (connect, choose, start); with `id`
 * the run's state decides the step, and while a worker is busy the run is polled once a second, so a
 * reload, a restart of the server or a day later simply carries on where the run is.
 */
export function RunScreen() {
  const { t } = useI18n();
  const params = useSearchParams();
  const id = params.get('id');
  const run = useQuery({
    queryKey: snipeKeys.run(id ?? ''),
    queryFn: () => snipeApi.getRun(id!),
    enabled: !!id,
    retry: false,
    refetchInterval: (query) => pollRun(query.state.data?.value.state),
  });

  const back = (
    <Button asChild variant="ghost">
      <Link href={routes.snipeit}>{t('snipeit.allRuns')}</Link>
    </Button>
  );

  if (!id) {
    return (
      <>
        <PageTitle title={t('snipeit.title')} />
        <PageHeader
          title={t('snipeit.newRun')}
          description={t('snipeit.description')}
          actions={back}
        />
        <NewRun preselected={params.get('connection')} />
      </>
    );
  }
  if (run.isError && !run.data) {
    return (
      <>
        <PageTitle title={t('snipeit.title')} />
        <EmptyState
          icon={Upload}
          title={t('snipeit.run.missing')}
          actions={
            <Button asChild>
              <Link href={routes.snipeit}>{t('snipeit.allRuns')}</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!run.data) {
    return (
      <>
        <PageTitle title={t('snipeit.title')} />
        <Skeleton className="h-8 w-64" />
      </>
    );
  }
  const current = run.data.value;
  return (
    <>
      <PageTitle title={t('snipeit.title')} />
      <PageHeader
        title={t('snipeit.title')}
        description={t('snipeit.run.startedFrom', { address: current.base_url })}
        actions={back}
      />
      {run.isError ? (
        <Banner tone="warning" className="mb-4">
          {t('snipeit.run.loadFailed')}
        </Banner>
      ) : null}
      <RunView run={current} />
    </>
  );
}
