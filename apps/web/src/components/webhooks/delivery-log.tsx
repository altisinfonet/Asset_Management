'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { PanelRightOpen, Repeat, Send } from 'lucide-react';
import { useState } from 'react';
import { FormError } from '@/components/auth/form-error';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button, IconButton } from '@/components/ui/button';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  DELIVERY_POLL_MS,
  DELIVERY_STATUSES,
  prettyJson,
  webhookKeys,
  webhooksApi,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
} from '@/lib/webhooks/api';
import { CodeBlock, DeliveryStatusBadge, eventText } from './webhook-parts';

const ALL = 'all';
const PAGE_SIZE = 25;

/**
 * The delivery log of one endpoint (M5-HOOK-02), newest first: time, event, status, HTTP code, time
 * taken and attempts, filtered by status and event, paged with Load more. A table from `md` up, stacked
 * cards on a phone. A delivery opens in a drawer with its request, response and attempts, and Send
 * again (refused while the endpoint is paused).
 */
export function DeliveryLog({
  endpoint,
  onQueued,
}: {
  endpoint: WebhookEndpoint;
  /** A replay was queued: the page watches it until it has a result. */
  onQueued: (delivery: WebhookDelivery) => void;
}) {
  const { t, formatDateTime, formatNumber } = useI18n();
  const [status, setStatus] = useState<string>(ALL);
  const [eventType, setEventType] = useState<string>(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  const filters = {
    ...(status !== ALL ? { status } : {}),
    ...(eventType !== ALL ? { event_type: eventType } : {}),
  };
  const log = useInfiniteQuery({
    queryKey: webhookKeys.deliveries(endpoint.id, filters),
    queryFn: ({ pageParam }) =>
      webhooksApi.deliveries(endpoint.id, {
        limit: PAGE_SIZE,
        ...(status !== ALL ? { status: status as WebhookDeliveryStatus } : {}),
        ...(eventType !== ALL ? { event_type: eventType } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    retry: false,
  });
  const rows = log.data?.pages.flatMap((page) => page.data) ?? [];
  const filtered = status !== ALL || eventType !== ALL;
  const eventOptions = [...new Set([...endpoint.events, 'ping'])];

  const time = (d: WebhookDelivery) => formatDateTime(d.created_at);
  // the table's compact form, so every column fits a desktop window (the full date is in the label)
  const shortTime = (d: WebhookDelivery) =>
    formatDateTime(d.created_at, { dateStyle: 'short', timeStyle: 'short' });
  const code = (d: WebhookDelivery) =>
    d.response_status === null ? '-' : String(d.response_status);
  const latency = (d: WebhookDelivery) =>
    d.latency_ms === null ? '-' : t('webhooks.log.ms', { ms: formatNumber(d.latency_ms) });
  const openLabel = (d: WebhookDelivery) =>
    t('webhooks.log.openNamed', { event: d.event_type, time: time(d) });
  const eventCell = (d: WebhookDelivery, wrap = false) => (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={wrap ? 'font-tag break-all' : 'font-tag whitespace-nowrap'}>
        {d.event_type}
      </span>
      {d.replay_of ? (
        <Badge tone="info" icon={Repeat}>
          {t('webhooks.log.replayOf')}
        </Badge>
      ) : null}
    </span>
  );

  return (
    <section aria-labelledby="webhook-log-heading" className="flex min-w-0 flex-col gap-3">
      <h3 id="webhook-log-heading" className="text-lg font-semibold text-text">
        {t('webhooks.log.heading')}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex w-full flex-col gap-1.5 sm:w-48">
          <span className="text-sm font-medium text-text">{t('webhooks.log.filterStatus')}</span>
          <Select
            aria-label={t('webhooks.log.filterStatus')}
            value={status}
            onValueChange={setStatus}
            options={[
              { value: ALL, label: t('webhooks.log.anyStatus') },
              ...DELIVERY_STATUSES.map((s) => ({ value: s, label: t(`webhooks.status.${s}`) })),
            ]}
          />
        </label>
        <label className="flex w-full flex-col gap-1.5 sm:w-64">
          <span className="text-sm font-medium text-text">{t('webhooks.log.filterEvent')}</span>
          <Select
            aria-label={t('webhooks.log.filterEvent')}
            value={eventType}
            onValueChange={setEventType}
            options={[
              { value: ALL, label: t('webhooks.log.anyEvent') },
              ...eventOptions.map((type) => ({ value: type, label: type })),
            ]}
          />
        </label>
      </div>

      {log.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void log.refetch()}>{t('common.retry')}</Button>}
        >
          {t('webhooks.log.loadFailed')}
        </Banner>
      ) : log.isPending ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface px-4 py-6 text-base text-muted">
          {filtered ? t('webhooks.log.emptyFiltered') : t('webhooks.log.empty')}
        </p>
      ) : (
        <>
          {/* from md up: a table */}
          <div className="hidden overflow-x-auto rounded-lg border border-border bg-surface md:block">
            <table className="w-full text-left text-sm" aria-label={t('webhooks.log.tableLabel')}>
              <thead>
                <tr className="border-b border-border bg-sunken text-xs whitespace-nowrap text-muted">
                  <th scope="col" className="px-2 py-2 font-semibold">
                    {t('webhooks.log.time')}
                  </th>
                  <th scope="col" className="px-2 py-2 font-semibold">
                    {t('webhooks.log.event')}
                  </th>
                  <th scope="col" className="px-2 py-2 font-semibold">
                    {t('webhooks.log.status')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">
                    {t('webhooks.log.code')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">
                    {t('webhooks.log.latency')}
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">
                    {t('webhooks.log.attempts')}
                  </th>
                  <th scope="col" className="px-2 py-2">
                    <span className="sr-only">{t('common.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr
                    key={d.id}
                    data-testid={`webhook-delivery-${d.id}`}
                    className="border-b border-border last:border-b-0 hover:bg-sunken"
                  >
                    <td className="px-2 py-2 whitespace-nowrap">{shortTime(d)}</td>
                    <td className="px-2 py-2">{eventCell(d)}</td>
                    <td className="px-2 py-2">
                      <DeliveryStatusBadge status={d.status} />
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{code(d)}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                      {latency(d)}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {formatNumber(d.attempt_count)}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <IconButton
                        size="icon-sm"
                        variant="secondary"
                        icon={PanelRightOpen}
                        label={openLabel(d)}
                        onClick={() => setOpenId(d.id)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* on a phone: one card per delivery */}
          <ul
            aria-label={t('webhooks.log.tableLabel')}
            className="flex flex-col gap-2 md:hidden"
            data-testid="webhook-delivery-cards"
          >
            {rows.map((d) => (
              <li
                key={d.id}
                data-testid={`webhook-delivery-card-${d.id}`}
                className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {eventCell(d, true)}
                  <DeliveryStatusBadge status={d.status} />
                </div>
                <p className="text-muted">{time(d)}</p>
                <dl className="grid grid-cols-3 gap-2">
                  <div>
                    <dt className="text-xs text-muted">{t('webhooks.log.code')}</dt>
                    <dd className="tabular-nums">{code(d)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t('webhooks.log.latency')}</dt>
                    <dd className="tabular-nums">{latency(d)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t('webhooks.log.attempts')}</dt>
                    <dd className="tabular-nums">{formatNumber(d.attempt_count)}</dd>
                  </div>
                </dl>
                <div>
                  <Button size="sm" aria-label={openLabel(d)} onClick={() => setOpenId(d.id)}>
                    {t('webhooks.log.open')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {log.hasNextPage ? (
            <div>
              <Button loading={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
                {t('webhooks.log.loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <p className="text-sm text-muted">{t('webhooks.log.kept')}</p>
      <DeliveryDrawer
        endpoint={endpoint}
        deliveryId={openId}
        onOpenChange={(open) => !open && setOpenId(null)}
        onQueued={(delivery) => {
          setOpenId(null);
          onQueued(delivery);
        }}
      />
    </section>
  );
}

/** One delivery: summary, the request (URL, headers, JSON body), the response, the attempts, Send again. */
export function DeliveryDrawer({
  endpoint,
  deliveryId,
  onOpenChange,
  onQueued,
}: {
  endpoint: WebhookEndpoint;
  deliveryId: string | null;
  onOpenChange: (open: boolean) => void;
  onQueued: (delivery: WebhookDelivery) => void;
}) {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const detail = useQuery({
    queryKey: webhookKeys.delivery(endpoint.id, deliveryId ?? ''),
    queryFn: () => webhooksApi.delivery(endpoint.id, deliveryId!),
    enabled: !!deliveryId,
    retry: false,
    // a first attempt on its way: read again until it has a result
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? DELIVERY_POLL_MS : false),
  });
  const paused = endpoint.status === 'paused';

  const replay = async () => {
    if (!deliveryId) return;
    setBusy(true);
    setError(null);
    try {
      const queued = await webhooksApi.replay(endpoint.id, deliveryId);
      toast({ variant: 'success', title: t('webhooks.detail.replayed') });
      void client.invalidateQueries({ queryKey: webhookKeys.allDeliveries(endpoint.id) });
      onQueued(queued);
    } catch (err) {
      setError(getApi().toUiError(err));
    } finally {
      setBusy(false);
    }
  };

  const d = detail.data && detail.data.id === deliveryId ? detail.data : undefined;
  const headerText = d
    ? Object.entries(d.request.headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n')
    : '';

  return (
    <Drawer
      open={!!deliveryId}
      onOpenChange={(open) => {
        if (!open) setError(null);
        onOpenChange(open);
      }}
    >
      <DrawerContent className="sm:w-[40rem]" data-testid="webhook-delivery-drawer">
        <DrawerHeader>
          <DrawerTitle>{t('webhooks.detail.title')}</DrawerTitle>
          <DrawerDescription className="wrap-anywhere">
            {d ? `${d.event_type} · ${formatDateTime(d.created_at)}` : t('common.loading')}
          </DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="flex min-w-0 flex-col gap-5">
          {detail.isError ? (
            <Banner tone="danger">{t('webhooks.detail.loadFailed')}</Banner>
          ) : !d ? (
            <div role="status" aria-busy="true" className="flex flex-col gap-2">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-32 w-full" />
              <span className="sr-only">{t('common.loading')}</span>
            </div>
          ) : (
            <>
              <section aria-labelledby="delivery-summary" className="flex flex-col gap-2">
                <h3 id="delivery-summary" className="text-base font-semibold text-text">
                  {t('webhooks.detail.summary')}
                </h3>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[10rem_1fr]">
                  <dt className="text-muted">{t('webhooks.detail.event')}</dt>
                  <dd className="wrap-anywhere">
                    <span className="font-tag">{d.event_type}</span>{' '}
                    <span className="text-muted">{eventText(t, d.event_type)}</span>
                  </dd>
                  <dt className="text-muted">{t('webhooks.detail.status')}</dt>
                  <dd data-testid="webhook-delivery-status">
                    <DeliveryStatusBadge status={d.status} />
                  </dd>
                  <dt className="text-muted">{t('webhooks.detail.created')}</dt>
                  <dd>{formatDateTime(d.created_at)}</dd>
                  {d.next_attempt_at ? (
                    <>
                      <dt className="text-muted">{t('webhooks.detail.nextAttempt')}</dt>
                      <dd>{formatDateTime(d.next_attempt_at)}</dd>
                    </>
                  ) : null}
                  {d.error ? (
                    <>
                      <dt className="text-muted">{t('webhooks.detail.error')}</dt>
                      <dd className="wrap-anywhere text-danger-text">{d.error}</dd>
                    </>
                  ) : null}
                  {d.replay_of ? (
                    <>
                      <dt className="text-muted">{t('webhooks.detail.replayOf')}</dt>
                      <dd className="font-tag break-all">
                        {t('webhooks.detail.replayOfValue', { id: d.replay_of })}
                      </dd>
                    </>
                  ) : null}
                  <dt className="text-muted">{t('webhooks.detail.deliveryId')}</dt>
                  <dd className="font-tag break-all">{d.id}</dd>
                  <dt className="text-muted">{t('webhooks.detail.eventId')}</dt>
                  <dd className="font-tag break-all">{d.event_id}</dd>
                </dl>
              </section>

              <section aria-labelledby="delivery-request" className="flex min-w-0 flex-col gap-2">
                <h3 id="delivery-request" className="text-base font-semibold text-text">
                  {t('webhooks.detail.request')}
                </h3>
                <p className="text-sm">
                  <span className="text-muted">{t('webhooks.detail.requestUrl')}: </span>
                  <span className="font-tag break-all" data-testid="webhook-request-url">
                    POST {d.request.url}
                  </span>
                </p>
                <h4 className="text-sm font-medium text-text">{t('webhooks.detail.headers')}</h4>
                <CodeBlock label={t('webhooks.detail.headers')}>{headerText}</CodeBlock>
                <h4 className="text-sm font-medium text-text">{t('webhooks.detail.body')}</h4>
                <CodeBlock label={t('webhooks.detail.body')} testId="webhook-request-body">
                  {prettyJson(d.request.body)}
                </CodeBlock>
              </section>

              <section aria-labelledby="delivery-response" className="flex min-w-0 flex-col gap-2">
                <h3 id="delivery-response" className="text-base font-semibold text-text">
                  {t('webhooks.detail.response')}
                </h3>
                {d.response.status === null && !d.response.body ? (
                  <p className="text-sm text-muted">{t('webhooks.detail.noResponse')}</p>
                ) : (
                  <>
                    <p className="text-sm" data-testid="webhook-response-status">
                      <span className="text-muted">{t('webhooks.detail.responseStatus')}: </span>
                      <span className="tabular-nums">{d.response.status ?? '-'}</span>
                    </p>
                    <h4 className="text-sm font-medium text-text">
                      {t('webhooks.detail.responseBody')}
                    </h4>
                    {d.response.body ? (
                      <CodeBlock label={t('webhooks.detail.responseBody')}>
                        {prettyJson(d.response.body)}
                      </CodeBlock>
                    ) : (
                      <p className="text-sm text-muted">{t('webhooks.detail.noBody')}</p>
                    )}
                  </>
                )}
              </section>

              <section aria-labelledby="delivery-attempts" className="flex flex-col gap-2">
                <h3 id="delivery-attempts" className="text-base font-semibold text-text">
                  {t('webhooks.detail.attempts')}
                </h3>
                {d.attempts.length === 0 ? (
                  <p className="text-sm text-muted">{t('webhooks.detail.noAttempts')}</p>
                ) : (
                  <ol
                    aria-label={t('webhooks.detail.attemptsLabel')}
                    className="flex flex-col divide-y divide-border rounded-md border border-border text-sm"
                    data-testid="webhook-attempts"
                  >
                    {d.attempts.map((attempt) => (
                      <li key={attempt.n} className="flex flex-col gap-0.5 px-3 py-2">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-medium">
                            {t('webhooks.detail.attemptN')} {attempt.n}
                          </span>
                          <span className="text-muted">{formatDateTime(attempt.at)}</span>
                          <Badge tone={attempt.outcome === 'succeeded' ? 'success' : 'danger'}>
                            {t(`webhooks.outcome.${attempt.outcome}`)}
                          </Badge>
                          <span className="tabular-nums">
                            {attempt.response_status === null
                              ? t('webhooks.log.noCode')
                              : `HTTP ${attempt.response_status}`}
                          </span>
                          <span className="text-muted tabular-nums">
                            {t('webhooks.log.ms', { ms: formatNumber(attempt.latency_ms) })}
                          </span>
                        </span>
                        {attempt.error ? (
                          <span className="wrap-anywhere text-muted">{attempt.error}</span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              {error ? (
                <FormError
                  message={`${t('webhooks.detail.replayFailed')} ${uiErrorText(t, error)}`}
                  requestId={error.requestId}
                />
              ) : null}
            </>
          )}
        </DrawerBody>
        <DrawerFooter className="justify-between">
          {paused ? (
            <p id="webhook-replay-paused" className="text-sm text-muted">
              {t('webhooks.detail.replayPaused')}
            </p>
          ) : (
            <span />
          )}
          <Button
            variant="primary"
            loading={busy}
            disabled={paused || !d}
            aria-describedby={paused ? 'webhook-replay-paused' : undefined}
            onClick={() => void replay()}
          >
            <Send aria-hidden className="size-4" />
            {t('webhooks.detail.replay')}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
