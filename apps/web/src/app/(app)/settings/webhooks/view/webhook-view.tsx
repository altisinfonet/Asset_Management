'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Pause, Pencil, Play, Send, Trash2, Webhook } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { PageTitle } from '@/components/page-title';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { DeliveryLog } from '@/components/webhooks/delivery-log';
import { EndpointDialog } from '@/components/webhooks/endpoint-dialog';
import { RotateSecretDialog } from '@/components/webhooks/rotate-dialog';
import { EndpointStatusBadge, LastDelivery, eventText } from '@/components/webhooks/webhook-parts';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { routes } from '@/lib/routes';
import {
  DELIVERY_POLL_FOR_MS,
  DELIVERY_POLL_MS,
  isDeliveryActive,
  webhookKeys,
  webhooksApi,
  type WebhookDelivery,
  type WebhookEndpoint,
} from '@/lib/webhooks/api';

/** One webhook endpoint (M5-HOOK-01..03) on `/settings/webhooks/view?id=` (ADR-0002). */
export function WebhookView() {
  const { t } = useI18n();
  const id = useSearchParams().get('id');
  if (!id) {
    return (
      <>
        <PageTitle title={t('webhooks.view.title')} />
        <EmptyState
          icon={Webhook}
          title={t('webhooks.view.noneSelected')}
          description={t('webhooks.view.noneSelectedHint')}
          actions={<BackLink />}
        />
      </>
    );
  }
  return <EndpointView id={id} />;
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Button asChild variant="primary">
      <Link href={routes.settings('webhooks')}>{t('webhooks.view.backToList')}</Link>
    </Button>
  );
}

/**
 * Reads a test or replay just sent until it has a result (at most 30 s), then refreshes the log and
 * the endpoint's health.
 */
function useWatchedDelivery(endpointId: string) {
  const client = useQueryClient();
  const [watched, setWatched] = useState<string | null>(null);
  const delivery = useQuery({
    queryKey: [...webhookKeys.delivery(endpointId, watched ?? ''), 'watch'],
    queryFn: () => webhooksApi.delivery(endpointId, watched!),
    enabled: !!watched,
    retry: false,
    refetchInterval: (query) =>
      !query.state.data || isDeliveryActive(query.state.data) ? DELIVERY_POLL_MS : false,
  });
  const done =
    !!watched &&
    ((delivery.data?.id === watched && !isDeliveryActive(delivery.data)) || delivery.isError);
  useEffect(() => {
    if (!watched) return;
    // never poll for long: a delivery that is still on its way after this shows its state in the log
    const timer = setTimeout(() => setWatched(null), DELIVERY_POLL_FOR_MS);
    return () => clearTimeout(timer);
  }, [watched]);
  useEffect(() => {
    if (!done) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the watched delivery has its result
    setWatched(null);
    void client.invalidateQueries({ queryKey: webhookKeys.allDeliveries(endpointId) });
    void client.invalidateQueries({ queryKey: webhookKeys.one(endpointId) });
    void client.invalidateQueries({ queryKey: webhookKeys.list() });
  }, [done, client, endpointId]);
  return (queued: WebhookDelivery) => {
    void client.invalidateQueries({ queryKey: webhookKeys.allDeliveries(endpointId) });
    if (isDeliveryActive(queued)) setWatched(queued.id);
  };
}

function EndpointView({ id }: { id: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const { toast } = useToast();
  const client = useQueryClient();
  const watch = useWatchedDelivery(id);
  const [editing, setEditing] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<'test' | 'pause' | null>(null);

  const item = useQuery({
    queryKey: webhookKeys.one(id),
    queryFn: () => webhooksApi.get(id),
    retry: false,
  });

  if (item.isLoading) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <PageTitle title={t('webhooks.view.title')} />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full max-w-3xl" />
        <span className="sr-only">{t('common.loading')}</span>
      </div>
    );
  }
  if (item.error || !item.data) {
    const ui = getApi().toUiError(item.error);
    return ui.kind === 'not_found' ? (
      <>
        <PageTitle title={t('webhooks.view.notFoundTitle')} />
        <EmptyState
          icon={Webhook}
          title={<span data-testid="webhook-not-found">{t('webhooks.view.notFoundTitle')}</span>}
          description={t('webhooks.view.notFoundHint')}
          actions={<BackLink />}
        />
      </>
    ) : (
      <Banner
        tone="danger"
        title={t('webhooks.view.loadFailed')}
        action={<Button onClick={() => void item.refetch()}>{t('common.retry')}</Button>}
      >
        {t(ui.messageKey)}
      </Banner>
    );
  }

  const { value: endpoint, etag } = item.data;
  const paused = endpoint.status === 'paused';
  const setEndpoint = (next: WebhookEndpoint) => {
    client.setQueryData(webhookKeys.one(id), { value: next, etag: undefined });
    // the action changed the version: read it again for its ETag before an edit or a delete
    void client.invalidateQueries({ queryKey: webhookKeys.one(id) });
    void client.invalidateQueries({ queryKey: webhookKeys.list() });
  };

  const sendTest = async () => {
    setBusy('test');
    try {
      const queued = await webhooksApi.sendTest(id);
      toast({ variant: 'success', title: t('webhooks.view.testSent') });
      watch(queued);
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('webhooks.view.testFailed'),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
    } finally {
      setBusy(null);
    }
  };

  const togglePause = async () => {
    setBusy('pause');
    try {
      const next = paused ? await webhooksApi.resume(id) : await webhooksApi.pause(id);
      setEndpoint(next);
      toast({
        variant: 'success',
        title: paused ? t('webhooks.view.resumed') : t('webhooks.view.paused'),
      });
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('webhooks.view.actionFailed'),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageTitle title={`${t('webhooks.view.title')}: ${endpoint.url}`} />
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-sm text-muted">{t('webhooks.view.title')}</p>
          <h2
            className="font-tag text-lg font-semibold wrap-anywhere text-text"
            data-testid="webhook-url"
          >
            {endpoint.url}
          </h2>
          {endpoint.description ? (
            <p className="text-base wrap-anywhere text-muted">{endpoint.description}</p>
          ) : null}
          <div>
            <EndpointStatusBadge endpoint={endpoint} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy === 'test'} onClick={() => void sendTest()}>
            <Send aria-hidden className="size-4" />
            {t('webhooks.view.sendTest')}
          </Button>
          <Button loading={busy === 'pause'} onClick={() => void togglePause()}>
            {paused ? (
              <Play aria-hidden className="size-4" />
            ) : (
              <Pause aria-hidden className="size-4" />
            )}
            {paused ? t('webhooks.view.resume') : t('webhooks.view.pause')}
          </Button>
          <Button onClick={() => setRotating(true)}>
            <KeyRound aria-hidden className="size-4" />
            {t('webhooks.view.rotate')}
          </Button>
          <Button onClick={() => setEditing(true)}>
            <Pencil aria-hidden className="size-4" />
            {t('webhooks.view.edit')}
          </Button>
          <Button onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden className="size-4" />
            {t('webhooks.view.delete')}
          </Button>
        </div>
      </div>

      {paused ? (
        <Banner
          tone={endpoint.paused_reason === 'failures' ? 'danger' : 'info'}
          className="max-w-3xl"
        >
          <span data-testid="webhook-paused-banner">
            {endpoint.paused_reason === 'failures'
              ? t('webhooks.view.pausedFailuresBanner')
              : t('webhooks.view.pausedManualBanner')}{' '}
            {t('webhooks.view.pausedNote')}
          </span>
        </Banner>
      ) : null}

      <Health endpoint={endpoint} />

      <section aria-labelledby="webhook-events-heading" className="flex max-w-3xl flex-col gap-2">
        <h3 id="webhook-events-heading" className="text-lg font-semibold text-text">
          {t('webhooks.view.events')}
        </h3>
        <ul className="flex flex-col gap-1 text-base">
          {endpoint.events.map((type) => (
            <li key={type} className="flex flex-wrap gap-x-2">
              <span className="font-tag text-sm break-all">{type}</span>
              <span className="text-muted">{eventText(t, type)}</span>
            </li>
          ))}
        </ul>
      </section>

      <DeliveryLog endpoint={endpoint} onQueued={watch} />

      <EndpointDialog open={editing} onOpenChange={setEditing} endpoint={endpoint} etag={etag} />
      <RotateSecretDialog open={rotating} onOpenChange={setRotating} endpoint={endpoint} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('webhooks.view.deleteTitle')}
        description={
          <span className="wrap-anywhere">
            {t('webhooks.view.deleteBody', { url: endpoint.url })}
          </span>
        }
        confirmLabel={t('webhooks.view.delete')}
        destructive
        onConfirm={async () => {
          await webhooksApi.remove(id, etag);
          client.removeQueries({ queryKey: webhookKeys.one(id) });
          await client.invalidateQueries({ queryKey: webhookKeys.list() });
          toast({ variant: 'success', title: t('webhooks.view.deleted') });
          router.push(routes.settings('webhooks'));
        }}
      />
    </div>
  );
}

/** Failures in a row, failing since, last success and last delivery, and the secret's rotation state. */
function Health({ endpoint }: { endpoint: WebhookEndpoint }) {
  const { t, formatDateTime, formatNumber } = useI18n();
  // `null` when no overlap is running (contract)
  const overlapRunning = !!endpoint.previous_secret_expires_at;
  const rows: Array<[string, ReactNode]> = [
    [
      t('webhooks.health.failures'),
      <span key="f" data-testid="webhook-failures">
        {formatNumber(endpoint.consecutive_failures)}
      </span>,
    ],
    [
      t('webhooks.health.failingSince'),
      endpoint.failing_since
        ? formatDateTime(endpoint.failing_since)
        : t('webhooks.health.healthy'),
    ],
    [
      t('webhooks.health.lastSuccess'),
      endpoint.last_success_at
        ? formatDateTime(endpoint.last_success_at)
        : t('webhooks.health.never'),
    ],
    [t('webhooks.health.lastDelivery'), <LastDelivery key="l" endpoint={endpoint} />],
    [
      t('webhooks.health.secret'),
      <span key="s" className="flex flex-col" data-testid="webhook-secret-state">
        <span>
          {endpoint.secret_rotated_at
            ? t('webhooks.health.secretRotated', {
                date: formatDateTime(endpoint.secret_rotated_at),
              })
            : t('webhooks.health.secretNever')}
        </span>
        {overlapRunning ? (
          <span className="text-muted">
            {t('webhooks.health.overlapUntil', {
              time: formatDateTime(endpoint.previous_secret_expires_at!),
            })}
          </span>
        ) : null}
      </span>,
    ],
  ];
  return (
    <section
      aria-labelledby="webhook-health-heading"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h3 id="webhook-health-heading" className="text-lg font-semibold text-text">
        {t('webhooks.health.heading')}
      </h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-base sm:grid-cols-[minmax(8rem,12rem)_1fr]">
        {rows.map(([label, content]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="mb-1 sm:mb-0">{content}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
