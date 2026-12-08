'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ApiKeyStatusBadge,
  KeyWarning,
  LastUsed,
  ScopeSummary,
} from '@/components/api-keys/api-key-parts';
import { CreateKeyDialog } from '@/components/api-keys/create-key-dialog';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { SectionHeader } from '@/components/registry/section-header';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import {
  API_KEY_FILTERS,
  apiKeyKeys,
  apiKeysApi,
  type ApiKey,
  type ApiKeyFilter,
} from '@/lib/api-keys/api';
import { routes } from '@/lib/routes';

function filterFrom(value: string | null): ApiKeyFilter | null {
  return API_KEY_FILTERS.includes(value as ApiKeyFilter) ? (value as ApiKeyFilter) : null;
}

/**
 * Settings > API keys (M5-API-01, ED-75): the organisation's keys with their owner, permissions,
 * expiry, last use and status, a filter kept in the address (`?status=`), Create API key (the key is
 * shown once) and Revoke. Administrators only (`apikey:manage`, the settings gate).
 */
export function ApiKeysScreen() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [filter, setFilter] = useState<ApiKeyFilter | null>(() => filterFrom(params.get('status')));
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const client = useQueryClient();
  const { toast } = useToast();

  // the address follows the filter (replace: Back leaves the page as it was)
  useEffect(() => {
    const current = new URLSearchParams(window.location.search).get('status');
    if (current === filter || (!current && !filter)) return;
    const base = routes.settings('api-keys');
    router.replace(filter ? `${base}?status=${filter}` : base, { scroll: false });
  }, [filter, router]);

  const list = useQuery({
    queryKey: apiKeyKeys.list(filter),
    queryFn: () => apiKeysApi.list({ limit: 100, ...(filter ? { status: filter } : {}) }),
    select: (page) => page.data,
    // the list stays on screen while another filter loads
    placeholderData: keepPreviousData,
    retry: false,
  });
  const rows = list.data ?? [];

  const createButton = (
    <Button variant="primary" onClick={() => setCreating(true)}>
      <Plus aria-hidden className="size-4" />
      {t('apiKeys.create')}
    </Button>
  );

  const revoke = async () => {
    if (!revoking) return;
    await apiKeysApi.revoke(revoking.id);
    toast({ variant: 'success', title: t('apiKeys.revokeDialog.done') });
    await client.invalidateQueries({ queryKey: apiKeyKeys.all });
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SectionHeader
        title={t('apiKeys.title')}
        description={t('apiKeys.description')}
        section="api-keys"
        actions={rows.length > 0 || filter ? createButton : undefined}
      />
      <div
        role="group"
        aria-label={t('apiKeys.filter.label')}
        className="flex flex-wrap items-center gap-1"
      >
        <span className="mr-1 text-sm text-muted" aria-hidden>
          {t('apiKeys.filter.label')}
        </span>
        {([null, ...API_KEY_FILTERS] as const).map((value) => (
          <Button
            key={value ?? 'all'}
            size="sm"
            variant={filter === value ? 'primary' : 'secondary'}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {t(`apiKeys.filter.${value ?? 'all'}`)}
          </Button>
        ))}
      </div>
      {list.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        >
          {t('apiKeys.loadFailed')}
        </Banner>
      ) : list.isSuccess && rows.length === 0 ? (
        filter ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-base text-muted">
            {t('apiKeys.filteredEmpty')}
          </p>
        ) : (
          <div className="rounded-lg border border-border bg-surface">
            <EmptyState
              icon={KeyRound}
              headingLevel="h3"
              title={t('apiKeys.empty.title')}
              description={t('apiKeys.empty.body')}
              actions={createButton}
            />
          </div>
        )
      ) : list.isPending ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : (
        <>
          {/* below `md` one card per key (a table would be cut off on a phone) */}
          <KeyCards keys={rows} onRevoke={setRevoking} />
          {/* from `md` up a fixed-layout table that wraps inside its columns, so it fits next to the
              settings sub-navigation at 768 and 1024 px without scrolling sideways */}
          <div
            className="hidden min-w-0 overflow-hidden rounded-lg border border-border bg-surface md:block"
            data-testid="api-key-table-box"
          >
            <table
              className="w-full table-fixed text-left text-sm"
              aria-label={t('apiKeys.tableLabel')}
            >
              <colgroup>
                <col className="w-[27%]" />
                <col className="w-[18%]" />
                <col className="w-[20%]" />
                <col className="w-[21%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-border bg-sunken text-xs text-muted">
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('apiKeys.columns.name')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('apiKeys.columns.permissions')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('apiKeys.columns.expires')}
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    {t('apiKeys.columns.lastUsed')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">
                    <span className="sr-only">{t('apiKeys.columns.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((key) => (
                  <tr
                    key={key.id}
                    className="border-b border-border align-top last:border-b-0 hover:bg-sunken"
                    data-testid={`api-key-row-${key.id}`}
                  >
                    <td className="px-3 py-2.5">
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="font-medium wrap-anywhere text-text">{key.name}</span>
                        <span className="font-tag text-xs break-all text-muted">
                          {`${key.key_prefix}…`}
                        </span>
                        <span className="wrap-anywhere text-xs text-muted">
                          {t('apiKeys.columns.owner')}:{' '}
                          {key.owner?.display_name ?? t('apiKeys.noOwner')}
                        </span>
                        <span>
                          <ApiKeyStatusBadge apiKey={key} wrap />
                        </span>
                        <KeyWarning apiKey={key} />
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <ScopeSummary apiKey={key} />
                    </td>
                    <td className="px-3 py-2.5">
                      <KeyDates apiKey={key} />
                    </td>
                    <td className="px-3 py-2.5">
                      <LastUsed apiKey={key} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {key.status === 'revoked' ? null : (
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={t('apiKeys.revokeLabel', { name: key.name })}
                          onClick={() => setRevoking(key)}
                        >
                          {t('apiKeys.revoke')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <CreateKeyDialog open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => (open ? undefined : setRevoking(null))}
        title={t('apiKeys.revokeDialog.title', { name: revoking?.name ?? '' })}
        description={t('apiKeys.revokeDialog.body')}
        confirmLabel={t('apiKeys.revokeDialog.confirm')}
        destructive
        onConfirm={revoke}
      />
    </div>
  );
}

/** Created and expires (or "Never"). */
function KeyDates({ apiKey }: { apiKey: ApiKey }) {
  const { t, formatDate } = useI18n();
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span>{apiKey.expires_at ? formatDate(apiKey.expires_at) : t('apiKeys.never')}</span>
      <span className="text-xs text-muted">
        {t('apiKeys.columns.created')}: {formatDate(apiKey.created_at)}
      </span>
    </span>
  );
}

/** The keys as stacked cards on a phone. */
function KeyCards({ keys, onRevoke }: { keys: ApiKey[]; onRevoke: (key: ApiKey) => void }) {
  const { t } = useI18n();
  return (
    <ul
      aria-label={t('apiKeys.cardsLabel')}
      data-testid="api-key-cards"
      className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface md:hidden"
    >
      {keys.map((key) => (
        <li
          key={key.id}
          className="border-b border-border px-3 py-3 last:border-b-0"
          data-testid={`api-key-card-${key.id}`}
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium wrap-anywhere text-text">{key.name}</span>
                <span className="font-tag text-xs break-all text-muted">{`${key.key_prefix}…`}</span>
              </span>
              <ApiKeyStatusBadge apiKey={key} />
            </div>
            <KeyWarning apiKey={key} />
            <CardLine label={t('apiKeys.columns.owner')}>
              {key.owner?.display_name ?? t('apiKeys.noOwner')}
            </CardLine>
            <CardLine label={t('apiKeys.columns.permissions')}>
              <ScopeSummary apiKey={key} />
            </CardLine>
            <CardLine label={t('apiKeys.columns.expires')}>
              <KeyDates apiKey={key} />
            </CardLine>
            <CardLine label={t('apiKeys.columns.lastUsed')}>
              <LastUsed apiKey={key} />
            </CardLine>
            {key.status === 'revoked' ? null : (
              <div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t('apiKeys.revokeLabel', { name: key.name })}
                  onClick={() => onRevoke(key)}
                >
                  {t('apiKeys.revoke')}
                </Button>
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CardLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[7rem_1fr] gap-2 text-sm">
      <span className="text-muted">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}
