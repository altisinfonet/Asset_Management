'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, Webhook } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SectionHeader } from '@/components/registry/section-header';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { EmptyState } from '@/components/ui/empty-state';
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

  const columns: DataTableColumn<WebhookEndpoint>[] = [
    {
      id: 'endpoint',
      header: t('webhooks.columns.endpoint'),
      cell: (endpoint) => (
        <span className="flex max-w-[22rem] min-w-[14rem] flex-col py-1.5 whitespace-normal">
          <Link
            href={routes.webhookView(endpoint.id)}
            className="rounded-sm font-medium break-all text-primary-text underline underline-offset-2"
          >
            {endpoint.url}
          </Link>
          <span className="text-muted">{endpoint.description || t('webhooks.noDescription')}</span>
        </span>
      ),
    },
    {
      id: 'events',
      header: t('webhooks.columns.events'),
      cell: (endpoint) => t('webhooks.eventCount', { count: endpoint.events.length }),
    },
    {
      id: 'status',
      header: t('webhooks.columns.status'),
      cell: (endpoint) => <EndpointStatusBadge endpoint={endpoint} />,
    },
    {
      id: 'last',
      header: t('webhooks.columns.lastDelivery'),
      cell: (endpoint) => <LastDelivery endpoint={endpoint} />,
    },
    {
      id: 'failures',
      header: t('webhooks.columns.failures'),
      align: 'end',
      cell: (endpoint) => formatNumber(endpoint.consecutive_failures),
    },
  ];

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
      ) : (
        <DataTable
          label={t('webhooks.tableLabel')}
          columns={columns}
          rows={rows}
          getRowId={(endpoint) => endpoint.id}
          getRowLabel={(endpoint) => endpoint.url}
          loading={list.isPending}
          skeletonRows={2}
        />
      )}
      <EndpointDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={(endpoint) => router.push(routes.webhookView(endpoint.id))}
      />
    </div>
  );
}
