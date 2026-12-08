'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Pencil, Play, Trash2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { AttachmentsPanel } from '@/components/files/attachments-panel';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { useLookups } from '@/lib/registry/queries';
import { repairsApi } from '@/lib/repairs/api';
import { isClosed } from '@/lib/repairs/helpers';
import { routes } from '@/lib/routes';
import { RepairStatusBadge, useMoneyText } from './repair-parts';
import { CompleteRepairDialog, EditRepairDialog } from './repair-dialogs';

/**
 * One repair in a drawer (WEB-17): what was recorded, the quotes, receipts and photos, and the
 * actions that fit its state (start work, close, cancel). Opened from the Repairs page and from an
 * asset's Repairs tab.
 */
export function RepairDrawer({
  repairId,
  onClose,
}: {
  repairId: string | null;
  onClose: () => void;
}) {
  const { t, formatDate } = useI18n();
  const { can } = useAuth();
  const { toast } = useToast();
  const client = useQueryClient();
  const lookups = useLookups();
  const money = useMoneyText();
  const [closing, setClosing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const repair = useQuery({
    queryKey: ['repairs', 'one', repairId],
    queryFn: () => repairsApi.get(repairId!),
    enabled: !!repairId,
    retry: false,
  });
  const value = repair.data?.value;
  const etag = repair.data?.etag;
  const manage = can('repair:manage');

  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ['repairs'] });
    await client.invalidateQueries({ queryKey: ['asset'] });
    await client.invalidateQueries({ queryKey: ['asset-history'] });
    await client.invalidateQueries({ queryKey: ['assets'] });
  };

  const change = async (status: 'in_progress' | 'cancelled', done: string) => {
    if (!value) return;
    await repairsApi.update(value.id, { status }, etag);
    await refresh();
    toast({ variant: 'success', title: done });
  };

  const rows: Array<[string, ReactNode]> = value
    ? [
        [t('repairs.detail.status'), <RepairStatusBadge key="s" status={value.status} />],
        [t('repairs.detail.kind'), t(`repairs.kinds.${value.kind ?? 'repair'}`)],
        [
          t('repairs.detail.asset'),
          value.asset_tag ? (
            <Link
              key="a"
              href={routes.assetView(value.asset_id)}
              className="rounded-sm font-tag text-primary-text underline underline-offset-2"
            >
              {value.asset_tag}
              {value.asset_name ? ` ${value.asset_name}` : ''}
            </Link>
          ) : (
            ''
          ),
        ],
        [t('repairs.detail.reported'), value.reported_at ? formatDate(value.reported_at) : ''],
        [t('repairs.detail.started'), value.started_at ? formatDate(value.started_at) : ''],
        [t('repairs.detail.completed'), value.completed_at ? formatDate(value.completed_at) : ''],
        [t('repairs.detail.vendor'), lookups.vendorById.get(value.vendor_id ?? '')?.name ?? ''],
        [t('repairs.detail.ticket'), value.ticket_ref ?? ''],
        [t('repairs.detail.cost'), money(value.cost)],
        [t('repairs.detail.what'), value.description ?? ''],
        [t('repairs.detail.resolution'), value.resolution_notes ?? ''],
      ]
    : [];

  return (
    <>
      <Drawer open={!!repairId} onOpenChange={(open) => !open && onClose()}>
        <DrawerContent>
          <DrawerHeader className="flex-row items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <DrawerTitle>{value?.title ?? t('repairs.detail.title')}</DrawerTitle>
              <DrawerDescription>{t('repairs.detail.description')}</DrawerDescription>
            </div>
            {/* Edit sits by the title (founder 2026-12-08): the footer keeps the repair's actions on one line */}
            {value && manage ? (
              // -mt-1: the same top as the drawer's close button (pinned 12px from the top; the header pads 16px)
              <Button size="sm" className="-mt-1" onClick={() => setEditing(true)}>
                <Pencil aria-hidden className="size-4" />
                {t('repairs.edit')}
              </Button>
            ) : null}
          </DrawerHeader>
          <DrawerBody>
            {repair.isLoading ? <Skeleton className="h-40 w-full" /> : null}
            {repair.error ? (
              <Banner tone="danger">
                {getApi().toUiError(repair.error).kind === 'not_found'
                  ? t('repairs.detail.notFound')
                  : uiErrorText(t, getApi().toUiError(repair.error))}
              </Banner>
            ) : null}
            {value ? (
              <div className="flex flex-col gap-5">
                <dl className="grid grid-cols-[minmax(6rem,8rem)_1fr] gap-x-4 gap-y-2 text-base">
                  {rows.map(([label, content]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted">{label}</dt>
                      <dd className="min-w-0 break-words">
                        {content || <span className="text-muted">{'-'}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                {can('attachment:read') ? (
                  <section aria-label={t('repairs.detail.files')} className="flex flex-col gap-2">
                    <h3 className="text-base font-semibold">{t('repairs.detail.files')}</h3>
                    <AttachmentsPanel
                      entityType="maintenance_record"
                      entityId={value.id}
                      // ED-67 amendment 2026-12-08: a closed repair takes late files (the final invoice)
                      // from someone who may manage repairs, and never loses one (the API refuses the delete)
                      canWrite={can('attachment:write') && (!isClosed(value) || manage)}
                      canDelete={can('attachment:write') && !isClosed(value)}
                      dropNote={isClosed(value) ? t('repairs.detail.closedFilesNote') : undefined}
                    />
                  </section>
                ) : null}
              </div>
            ) : null}
          </DrawerBody>
          <DrawerFooter>
            {value && manage && !isClosed(value) ? (
              // its own full-width line above the buttons: in the button row it was squeezed into a narrow
              // column and, on a narrow window, spilled out of the drawer (founder report 2026-12-08)
              <p className="basis-full text-sm text-muted" data-testid="repair-delete-hint">
                {t('repairs.deleteOpenHint')}
              </p>
            ) : null}
            {value && manage && isClosed(value) ? (
              <Button variant="danger" onClick={() => setDeleting(true)}>
                <Trash2 aria-hidden className="size-4" />
                {t('repairs.deleteRepair')}
              </Button>
            ) : null}
            {value && manage && !isClosed(value) ? (
              <div className="mr-auto flex flex-wrap gap-2">
                {value.status === 'open' ? (
                  <Button
                    onClick={() =>
                      void change('in_progress', t('repairs.started')).catch((err: unknown) => {
                        const ui = getApi().toUiError(err);
                        toast({
                          variant: 'danger',
                          title: uiErrorText(t, ui),
                          requestId: ui.requestId,
                        });
                      })
                    }
                  >
                    <Play aria-hidden className="size-4" />
                    {t('repairs.start')}
                  </Button>
                ) : null}
                <Button onClick={() => setCancelling(true)}>
                  <XCircle aria-hidden className="size-4" />
                  {t('repairs.cancelRepair')}
                </Button>
              </div>
            ) : null}
            {value && manage && !isClosed(value) ? (
              <Button variant="primary" onClick={() => setClosing(true)}>
                <CircleCheck aria-hidden className="size-4" />
                {t('repairs.complete')}
              </Button>
            ) : null}
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
      <CompleteRepairDialog
        open={closing}
        onOpenChange={setClosing}
        repair={value ?? null}
        etag={etag}
      />
      <EditRepairDialog
        open={editing}
        onOpenChange={setEditing}
        repair={value ?? null}
        etag={etag}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('repairs.deleteTitle', { title: value?.title ?? '' })}
        description={t('repairs.deleteDescription')}
        confirmLabel={t('repairs.deleteConfirm')}
        destructive
        onConfirm={async () => {
          if (!value) return;
          // AT-029: the API's soft delete (archive), audited as repair.archived; refused while open
          await repairsApi.archive(value.id, etag);
          onClose();
          await refresh();
          toast({ variant: 'success', title: t('repairs.deleted') });
        }}
      />
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t('repairs.cancelTitle')}
        description={t('repairs.cancelDescription')}
        confirmLabel={t('repairs.cancelConfirm')}
        destructive
        onConfirm={() => change('cancelled', t('repairs.cancelled'))}
      />
    </>
  );
}
