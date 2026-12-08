'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { DataTable, type DataTableColumn } from '@/components/ui/data-table';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import { routes } from '@/lib/routes';
import { snipeApi, snipeKeys, type IntegrationConnection } from '@/lib/snipeit/api';
import { testFailureText } from '@/lib/snipeit/helpers';

/**
 * The saved Snipe-IT connections (M5-SNIPE-04): name, address and the last test, with Test, Import (a
 * new run with it) and Delete (with `If-Match`; its encrypted token goes too). The token itself is
 * never shown: the API does not return it.
 */
export function SavedConnections() {
  const { t, formatDateTime } = useI18n();
  const client = useQueryClient();
  const { toast } = useToast();
  const [testing, setTesting] = useState<string | null>(null);
  const [removing, setRemoving] = useState<IntegrationConnection | null>(null);
  const connections = useQuery({
    queryKey: snipeKeys.connections(),
    queryFn: () => snipeApi.listConnections(),
  });

  const test = async (connection: IntegrationConnection) => {
    setTesting(connection.id);
    try {
      const result = await snipeApi.testConnection(connection.id);
      toast(
        result.ok
          ? {
              variant: 'success',
              title: t('snipeit.connections.testOk', { name: connection.label }),
            }
          : {
              variant: 'danger',
              title: t('snipeit.connections.testFailed', {
                name: connection.label,
                reason: testFailureText(t, result),
              }),
            },
      );
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: `${t('snipeit.test.callFailed')} ${uiErrorText(t, ui)}`,
        requestId: ui.requestId,
      });
    } finally {
      setTesting(null);
      await client.invalidateQueries({ queryKey: snipeKeys.connections() });
    }
  };

  const columns: DataTableColumn<IntegrationConnection>[] = [
    {
      id: 'name',
      header: t('snipeit.connections.columns.name'),
      sticky: true,
      cell: (c) => <span className="font-medium text-text">{c.label}</span>,
    },
    {
      id: 'address',
      header: t('snipeit.connections.columns.address'),
      mono: true,
      maxWidth: '18rem',
      cell: (c) => c.base_url,
    },
    {
      id: 'lastTest',
      header: t('snipeit.connections.columns.lastTest'),
      cell: (c) =>
        !c.last_tested_at
          ? t('snipeit.connections.never')
          : c.last_test_ok
            ? t('snipeit.connections.lastOk', { date: formatDateTime(c.last_tested_at) })
            : t('snipeit.connections.lastFailed', { date: formatDateTime(c.last_tested_at) }),
    },
    {
      id: 'actions',
      header: t('snipeit.connections.columns.actions'),
      srOnlyHeader: true,
      align: 'end',
      cell: (c) => (
        <span className="flex justify-end gap-2">
          <Button
            size="sm"
            loading={testing === c.id}
            aria-label={t('snipeit.connections.testNamed', { name: c.label })}
            onClick={() => void test(c)}
          >
            {t('snipeit.connections.test')}
          </Button>
          <Button asChild size="sm">
            <Link
              href={routes.snipeitNew(c.id)}
              aria-label={t('snipeit.connections.useNamed', { name: c.label })}
            >
              {t('snipeit.connections.use')}
            </Link>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('snipeit.connections.removeNamed', { name: c.label })}
            onClick={() => setRemoving(c)}
          >
            {t('snipeit.connections.remove')}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <section aria-labelledby="snipeit-connections-heading" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="snipeit-connections-heading" className="text-lg font-semibold text-text">
          {t('snipeit.connections.heading')}
        </h2>
        <p className="text-sm text-muted">{t('snipeit.connections.description')}</p>
      </div>
      {connections.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void connections.refetch()}>{t('common.retry')}</Button>}
        >
          {t('snipeit.connections.loadFailed')}
        </Banner>
      ) : null}
      <DataTable
        label={t('snipeit.connections.tableLabel')}
        columns={columns}
        rows={connections.data ?? []}
        getRowId={(c) => c.id}
        getRowLabel={(c) => c.label}
        loading={connections.isPending}
        empty={<p className="px-4 py-6 text-base text-muted">{t('snipeit.connections.empty')}</p>}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t('snipeit.connections.removeTitle', { name: removing?.label ?? '' })}
        description={t('snipeit.connections.removeDescription')}
        confirmLabel={t('snipeit.connections.removeConfirm')}
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await snipeApi.deleteConnection(removing.id);
          toast({
            variant: 'success',
            title: t('snipeit.connections.removed', { name: removing.label }),
          });
          await client.invalidateQueries({ queryKey: snipeKeys.all });
        }}
      />
    </section>
  );
}
