'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { createKeyKeeper } from '@/lib/custody/helpers';
import { routes } from '@/lib/routes';
import { snipeApi, snipeKeys, type SnipeItRun } from '@/lib/snipeit/api';
import { snipeErrorText, type SnipeErrorText } from '@/lib/snipeit/error-text';
import {
  canCancelRun,
  isReportType,
  reportRows,
  reportTotals,
  runPercent,
  stepForRun,
  throttledUntil,
} from '@/lib/snipeit/helpers';
import { ReportTable } from './report-table';
import { RunStepper } from './run-stepper';

type Action = (id: string) => Promise<unknown>;

/** Calls a run action, refreshes the run and keeps the reason of a refusal. */
function useRunAction(run: SnipeItRun, fallback: string) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SnipeErrorText | null>(null);
  const call = async (action: Action) => {
    setBusy(true);
    setError(null);
    try {
      await action(run.id);
    } catch (err) {
      setError(snipeErrorText(t, err, fallback));
    } finally {
      await client.invalidateQueries({ queryKey: snipeKeys.run(run.id) });
      void client.invalidateQueries({ queryKey: snipeKeys.runs() });
      setBusy(false);
    }
  };
  return { busy, error, call };
}

function ErrorText({ error }: { error: SnipeErrorText | null }) {
  return error ? (
    <FormError message={error.message} requestId={error.requestId} details={error.details} />
  ) : null;
}

/** "Reading assets: 120 of 300 (40%)" for a running phase, with the bar under it. */
function Progress({ run, phase }: { run: SnipeItRun; phase: 'fetch' | 'dryRun' | 'importing' }) {
  const { t, formatNumber } = useI18n();
  const percent = runPercent(run);
  const { done, total } = run.progress;
  const stage = run.progress.stage ?? run.stage;
  const stageName = stage && isReportType(stage) ? t(`snipeit.objects.${stage}`) : null;
  const key =
    phase === 'fetch'
      ? 'snipeit.fetch'
      : phase === 'dryRun'
        ? 'snipeit.dryRun'
        : 'snipeit.importing';
  const values = {
    done: formatNumber(done),
    total: formatNumber(total),
    percent,
    stage: stageName ? stageName.toLowerCase() : '',
  };
  const text =
    total === 0
      ? t('snipeit.run.waiting')
      : phase === 'dryRun'
        ? stageName
          ? t('snipeit.dryRun.running', values)
          : t('snipeit.dryRun.runningNoStage', values)
        : stageName
          ? t(`${key as 'snipeit.fetch' | 'snipeit.importing'}.progress`, values)
          : t(`${key as 'snipeit.fetch' | 'snipeit.importing'}.progressNoStage`, values);
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="text-base text-text" data-testid="snipeit-progress-text">
        {text}
      </p>
      <progress
        className="h-3 w-full"
        value={percent}
        max={100}
        aria-label={t(`${key}.progressLabel`)}
        data-testid="snipeit-progress"
      />
    </div>
  );
}

/** A plain line when Snipe-IT asked us to wait (a `429`): when the run goes on. */
function Throttled({ run }: { run: SnipeItRun }) {
  const { t, formatDateTime } = useI18n();
  const until = throttledUntil(run);
  if (!until) return null;
  return (
    <Banner tone="info">
      <span data-testid="snipeit-throttled">
        {t('snipeit.run.throttled', {
          time: formatDateTime(until, { dateStyle: undefined, timeStyle: 'medium' }),
        })}
      </span>
    </Banner>
  );
}

function CancelBar({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const { busy, error, call } = useRunAction(run, t('snipeit.run.cancelFailed'));
  const stopping = run.cancel_requested;
  return (
    <div className="flex flex-col gap-2">
      {stopping ? <Banner tone="info">{t('snipeit.run.cancelling')}</Banner> : null}
      <ErrorText error={error} />
      {canCancelRun(run) ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={busy || stopping} onClick={() => void call(snipeApi.cancel)}>
            {t('snipeit.run.cancel')}
          </Button>
          <p className="text-sm text-muted">{t('snipeit.run.cancelNote')}</p>
        </div>
      ) : null}
    </div>
  );
}

function Running({
  run,
  heading,
  phase,
  banner,
}: {
  run: SnipeItRun;
  heading: string;
  phase: 'fetch' | 'dryRun' | 'importing';
  banner?: string;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="snipeit-run-heading" className="flex max-w-3xl flex-col gap-4">
      <h2 id="snipeit-run-heading" className="text-lg font-semibold text-text">
        {heading}
      </h2>
      {banner ? <Banner tone="info">{banner}</Banner> : null}
      <Progress run={run} phase={phase} />
      <Throttled run={run} />
      {phase === 'fetch' && run.requests_made > 0 ? (
        <p className="text-sm text-muted">
          {t('snipeit.run.requests', { count: run.requests_made })}
        </p>
      ) : null}
      {phase === 'importing' ? <ReportTable run={run} mode="result" /> : null}
      <CancelBar run={run} />
      <p className="text-sm text-muted">{t('snipeit.run.leaveNote')}</p>
    </section>
  );
}

/** Read, ready for the dry run: what Snipe-IT had and what was read. */
function Fetched({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const { busy, error, call } = useRunAction(run, t('snipeit.dryRun.startFailed'));
  return (
    <section aria-labelledby="snipeit-run-heading" className="flex flex-col gap-4">
      <h2 id="snipeit-run-heading" className="text-lg font-semibold text-text">
        {t('snipeit.dryRun.heading')}
      </h2>
      <Banner tone="info">{t('snipeit.dryRun.fetched')}</Banner>
      <ReportTable run={run} mode="fetch" />
      <ErrorText error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={busy} onClick={() => void call(snipeApi.dryRun)}>
          {t('snipeit.dryRun.start')}
        </Button>
      </div>
      <CancelBar run={run} />
    </section>
  );
}

/** The dry run is done: the reconciliation table, the child imports' rows, and Import. */
function Reviewed({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const keys = useRef(createKeyKeeper());
  const again = useRunAction(run, t('snipeit.dryRun.startFailed'));
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<SnipeErrorText | null>(null);
  const totals = reportTotals(reportRows(run));
  const toWrite = totals.plan.create + totals.plan.update;

  const commit = async () => {
    if (!run.dry_run_digest) return;
    setCommitting(true);
    setError(null);
    try {
      await snipeApi.commit(run.id, run.dry_run_digest, keys.current.keyFor(run.dry_run_digest));
    } catch (err) {
      setError(snipeErrorText(t, err, t('snipeit.dryRun.importFailed')));
    } finally {
      await client.invalidateQueries({ queryKey: snipeKeys.run(run.id) });
      void client.invalidateQueries({ queryKey: snipeKeys.runs() });
      setCommitting(false);
    }
  };

  return (
    <section aria-labelledby="snipeit-run-heading" className="flex flex-col gap-4">
      <h2 id="snipeit-run-heading" className="text-lg font-semibold text-text">
        {t('snipeit.dryRun.heading')}
      </h2>
      <Banner tone="info">{t('snipeit.dryRun.banner')}</Banner>
      <p className="text-sm text-muted">{t('snipeit.dryRun.reviewNote')}</p>
      <ReportTable run={run} mode="plan" />
      {totals.plan.error > 0 && toWrite > 0 ? (
        <Banner tone="warning">
          {t('snipeit.dryRun.errorsWillBeSkipped', { count: totals.plan.error })}
        </Banner>
      ) : null}
      {toWrite === 0 ? <Banner tone="info">{t('snipeit.dryRun.nothing')}</Banner> : null}
      <ErrorText error={error ?? again.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={again.busy || committing}
          onClick={() => void again.call(snipeApi.dryRun)}
        >
          {t('snipeit.dryRun.again')}
        </Button>
        <Button
          variant="primary"
          loading={committing}
          disabled={toWrite === 0 || again.busy}
          onClick={() => void commit()}
        >
          {toWrite === 0
            ? t('snipeit.dryRun.import')
            : t('snipeit.dryRun.importCount', { count: toWrite })}
        </Button>
      </div>
      <CancelBar run={run} />
    </section>
  );
}

function Failed({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const { busy, error, call } = useRunAction(run, t('snipeit.done.resumeFailed'));
  const missing = error?.code === 'integration-connection-missing' || !run.connection_id;
  // the run went past what one import may stage (security review 2026-12-16): the sentence in the person's language
  const stagingLimit = Object.values(run.counts ?? {}).some((c) =>
    c?.reasons?.some((r) => r.code === 'staging-limit'),
  );
  return (
    <section aria-labelledby="snipeit-run-heading" className="flex max-w-3xl flex-col gap-4">
      <h2 id="snipeit-run-heading" className="text-lg font-semibold text-text">
        {t('snipeit.done.failedHeading')}
      </h2>
      <Banner tone="danger">
        <span className="flex flex-col gap-1">
          <span data-testid="snipeit-error">
            {stagingLimit
              ? t('snipeit.done.stagingLimit')
              : (run.error ?? t('snipeit.done.failedUnknown'))}
          </span>
          {run.failed_phase ? (
            <span>
              {t('snipeit.done.failedPhase', {
                phase: t(`snipeit.done.phases.${run.failed_phase}`),
              })}
            </span>
          ) : null}
        </span>
      </Banner>
      {missing ? (
        <Banner tone="warning">{t('snipeit.done.connectionMissing')}</Banner>
      ) : (
        <ErrorText error={error} />
      )}
      {reportRows(run).length > 0 ? <ReportTable run={run} mode="result" /> : null}
      <div className="flex flex-wrap items-center gap-3">
        {missing ? (
          <Button asChild variant="primary">
            <Link href={routes.snipeitNew()}>{t('snipeit.done.another')}</Link>
          </Button>
        ) : (
          <Button variant="primary" loading={busy} onClick={() => void call(snipeApi.resume)}>
            {t('snipeit.done.resume')}
          </Button>
        )}
      </div>
      {missing ? null : <p className="text-sm text-muted">{t('snipeit.done.resumeNote')}</p>}
      <CancelBar run={run} />
    </section>
  );
}

function Finished({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const cancelled = run.state === 'cancelled';
  const totals = reportTotals(reportRows(run));
  return (
    <section aria-labelledby="snipeit-run-heading" className="flex flex-col gap-4">
      <h2 id="snipeit-run-heading" className="text-lg font-semibold text-text">
        {cancelled ? t('snipeit.done.cancelledHeading') : t('snipeit.done.heading')}
      </h2>
      {cancelled ? (
        <Banner tone="warning">{t('snipeit.done.cancelled')}</Banner>
      ) : totals.result.error > 0 ? (
        <Banner tone="success">
          {t('snipeit.done.withErrors', { count: totals.result.error })}
        </Banner>
      ) : (
        <Banner tone="success">{t('snipeit.done.success')}</Banner>
      )}
      {reportRows(run).length > 0 ? <ReportTable run={run} mode="result" /> : null}
      {cancelled ? null : (
        <p className="max-w-3xl text-base text-text">{t('snipeit.done.runAgain')}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {cancelled ? null : (
          <Button asChild variant="primary">
            <Link href={routes.assets}>{t('snipeit.done.viewAssets')}</Link>
          </Button>
        )}
        <Button asChild>
          <Link href={routes.snipeitNew()}>{t('snipeit.done.another')}</Link>
        </Button>
      </div>
    </section>
  );
}

/** One run, by its state: reading, ready for the dry run, the review, importing, done, failed. */
export function RunView({ run }: { run: SnipeItRun }) {
  const { t } = useI18n();
  const step = stepForRun(run.state);
  return (
    <>
      <RunStepper step={step} />
      {run.state === 'fetching' ? (
        <Running
          run={run}
          heading={t('snipeit.fetch.heading')}
          phase="fetch"
          banner={t('snipeit.fetch.banner')}
        />
      ) : null}
      {run.state === 'fetched' ? <Fetched run={run} /> : null}
      {run.state === 'dry_running' ? (
        <Running
          run={run}
          heading={t('snipeit.dryRun.heading')}
          phase="dryRun"
          banner={t('snipeit.dryRun.banner')}
        />
      ) : null}
      {run.state === 'dry_run_done' ? <Reviewed run={run} /> : null}
      {run.state === 'committing' ? (
        <Running run={run} heading={t('snipeit.importing.heading')} phase="importing" />
      ) : null}
      {run.state === 'failed' ? <Failed run={run} /> : null}
      {run.state === 'completed' || run.state === 'cancelled' ? <Finished run={run} /> : null}
    </>
  );
}
