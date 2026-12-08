'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Plus, Webhook } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SectionHeader } from '@/components/registry/section-header';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { EndpointDialog } from '@/components/webhooks/endpoint-dialog';
import { EndpointStatusBadge, LastDelivery } from '@/components/webhooks/webhook-parts';
import { useI18n } from '@/i18n';
import { routes } from '@/lib/routes';
import { webhookKeys, webhooksApi, type WebhookEndpoint } from '@/lib/webhooks/api';

/**
 * Settings > Webhooks (M5-HOOK-01): the organisation's endpoints with their status and health, an
 * empty state that says what a webhook is, and Add endpoint. Administrators only (`webhook:manage`,
 * the settings gate). One endpoint opens on `/settings/webhooks/view?id=`.
 */
export function WebhooksScreen() {
  const { t, formatNumber } = useI18n();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: webhookKeys.list(),
    queryFn: () => webhooksApi.list({ limit: 100 }),
    select: (page) => page.data,
    retry: false,
  });

  const rows = list.data ?? [];
  const addButton = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      <Plus aria-hidden className="size-4" />
      {t('webhooks.add')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={t('webhooks.title')}
        description={t('webhooks.description')}
        section="webhooks"
        actions={rows.length > 0 ? addButton : undefined}
      />
      {list.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        >
          {t('webhooks.loadFailed')}
        </Banner>
      ) : list.isSuccess && rows.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            icon={Webhook}
            headingLevel="h3"
            title={t('webhooks.empty.title')}
            description={t('webhooks.empty.body')}
            actions={addButton}
          />
        </div>
      ) : list.isPending ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : (
        <>
          {/* below `md` one card per endpoint (a table would be cut off on a phone) */}
          <EndpointCards endpoints={rows} />
          {/* from `md` up a fixed-layout table that wraps inside its columns, so it fits next to the
              settings sub-navigation at 1024 px without scrolling sideways */}
          <div
            className="hidden min-w-0 overflow-hidden rounded-lg border border-border bg-surface md:block"
            data-testid="webhook-table-box"
          >
            <table
              className="w-full table-fixed text-left text-sm"
              aria-label={t('webhooks.tableLabel')}
            >
              <colgroup>
                <col className="w-[40%]" />
                <col className="w-[24%]" />
                <col className="w-[22%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-border bg-sunken text-xs text-muted">
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('webhooks.columns.endpoint')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('webhooks.columns.status')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('webhooks.columns.lastDelivery')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    {t('webhooks.columns.failures')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((endpoint) => (
                  <tr
                    key={endpoint.id}
                    className="border-b border-border align-top last:border-b-0 hover:bg-sunken"
                  >
                    <td className="px-3 py-2.5">
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <Link
                          href={routes.webhookView(endpoint.id)}
                          className="rounded-sm font-medium break-all text-primary-text underline underline-offset-2"
                        >
                          {endpoint.url}
                        </Link>
                        <span className="wrap-anywhere text-muted">
                          {endpoint.description || t('webhooks.noDescription')}
                        </span>
                        <span className="text-xs text-muted">
                          {t('webhooks.eventCount', { count: endpoint.events.length })}
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <EndpointStatusBadge endpoint={endpoint} wrap />
                    </td>
                    <td className="px-3 py-2.5">
                      <LastDelivery endpoint={endpoint} stacked />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatNumber(endpoint.consecutive_failures)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <EndpointDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={(endpoint) => router.push(routes.webhookView(endpoint.id))}
      />
    </div>
  );
}

/** The endpoints as stacked cards on a phone; a tap opens the endpoint. */
function EndpointCards({ endpoints }: { endpoints: WebhookEndpoint[] }) {
  const { t, formatNumber } = useI18n();
  return (
    <ul
      aria-label={t('webhooks.tableLabel')}
      data-testid="webhook-endpoint-cards"
      className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface md:hidden"
    >
      {endpoints.map((endpoint) => (
        <li key={endpoint.id} className="border-b border-border last:border-b-0">
          <Link
            href={routes.webhookView(endpoint.id)}
            data-testid={`webhook-endpoint-card-${endpoint.id}`}
            className="flex min-w-0 items-start gap-2 px-3 py-3 hover:bg-sunken"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="font-medium break-all text-primary-text">{endpoint.url}</span>
              <span className="wrap-anywhere text-sm text-muted">
                {endpoint.description || t('webhooks.noDescription')}
              </span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <EndpointStatusBadge endpoint={endpoint} wrap />
                <span className="text-muted">
                  {t('webhooks.eventCount', { count: endpoint.events.length })}
                </span>
              </span>
              <span className="text-sm">
                <span className="text-muted">{t('webhooks.columns.lastDelivery')}: </span>
                <LastDelivery endpoint={endpoint} />
              </span>
              <span className="text-sm">
                <span className="text-muted">{t('webhooks.columns.failures')}: </span>
                <span className="tabular-nums">{formatNumber(endpoint.consecutive_failures)}</span>
              </span>
            </span>
            <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-muted" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
