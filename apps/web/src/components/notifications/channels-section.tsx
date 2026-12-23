'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Pause, Plus, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi } from '@/lib/api';
import { uiErrorText } from '@/lib/error-text';
import {
  channelKeys,
  channelsApi,
  type NotificationChannel,
} from '@/lib/notifications/channels-api';
import { usePlan } from '@/lib/plan/queries';
import { ChannelDialog } from './channel-dialog';

/**
 * Settings > Notification rules, the section "Channels" (V1.1-3, ED-108, `notification:manage`): the
 * Slack and Microsoft Teams channels that get the team alerts. A plan without `chat_alerts` can still
 * list, pause and delete them, but not add, change, resume or test.
 */
export function ChannelsSection() {
  const { t } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const locked = usePlan().data?.features.chat_alerts === false;
  const list = useQuery({
    queryKey: channelKeys.list(),
    queryFn: () => channelsApi.list(),
    retry: false,
  });
  const [dialog, setDialog] = useState<{ channel?: NotificationChannel } | null>(null);
  const [deleting, setDeleting] = useState<NotificationChannel | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const channels = list.data ?? [];

  const setStatus = async (channel: NotificationChannel, pause: boolean) => {
    setBusy(channel.id);
    try {
      await (pause ? channelsApi.pause(channel.id) : channelsApi.resume(channel.id));
      await client.invalidateQueries({ queryKey: channelKeys.list() });
      toast({
        variant: 'success',
        title: t(pause ? 'notifications.channels.paused' : 'notifications.channels.resumed', {
          name: channel.name,
        }),
      });
    } catch (err) {
      const ui = getApi().toUiError(err);
      toast({
        variant: 'danger',
        title: t('notifications.channels.changeFailed'),
        description: uiErrorText(t, ui),
        requestId: ui.requestId,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="channels-heading" className="flex max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="channels-heading" className="text-lg font-semibold text-text">
            {t('notifications.channels.title')}
          </h2>
          <p className="mt-1 text-base text-muted">{t('notifications.channels.description')}</p>
        </div>
        {locked || !list.isSuccess ? null : (
          <Button variant="primary" onClick={() => setDialog({})}>
            <Plus aria-hidden className="size-4" />
            {t('notifications.channels.add')}
          </Button>
        )}
      </div>
      {locked ? (
        <Banner tone="info">
          <p>{t('notifications.channels.locked')}</p>
          <Link href="/settings/plan" className="font-medium underline underline-offset-2">
            {t('notifications.channels.seePlans')}
          </Link>
        </Banner>
      ) : null}
      {list.isError ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        >
          {t('notifications.channels.loadFailed')}
        </Banner>
      ) : list.isPending ? (
        <div role="status" aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <span className="sr-only">{t('common.loading')}</span>
        </div>
      ) : channels.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-base text-muted">
          {t('notifications.channels.empty')}
        </p>
      ) : (
        <ul
          aria-label={t('notifications.channels.title')}
          className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface"
        >
          {channels.map((channel) => (
            <li
              key={channel.id}
              className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0"
            >
              <ChannelSummary channel={channel} />
              <div className="flex flex-wrap items-center gap-2">
                {locked ? null : (
                  <Button
                    size="sm"
                    aria-label={t('notifications.channels.editNamed', { name: channel.name })}
                    onClick={() => setDialog({ channel })}
                  >
                    {t('notifications.channels.edit')}
                  </Button>
                )}
                {channel.status === 'active' ? (
                  <Button
                    size="sm"
                    disabled={busy === channel.id}
                    aria-label={t('notifications.channels.pauseNamed', { name: channel.name })}
                    onClick={() => void setStatus(channel, true)}
                  >
                    {t('notifications.channels.pause')}
                  </Button>
                ) : locked ? null : (
                  <Button
                    size="sm"
                    disabled={busy === channel.id}
                    aria-label={t('notifications.channels.resumeNamed', { name: channel.name })}
                    onClick={() => void setStatus(channel, false)}
                  >
                    {t('notifications.channels.resume')}
                  </Button>
                )}
                <Button
                  size="sm"
                  aria-label={t('notifications.channels.deleteNamed', { name: channel.name })}
                  onClick={() => setDeleting(channel)}
                >
                  {t('notifications.channels.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ChannelDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        channel={dialog?.channel}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('notifications.channels.deleteTitle')}
        description={
          <span className="wrap-anywhere">
            {t('notifications.channels.deleteBody', { name: deleting?.name ?? '' })}
          </span>
        }
        confirmLabel={t('notifications.channels.delete')}
        destructive
        onConfirm={async () => {
          await channelsApi.remove(deleting!.id);
          await client.invalidateQueries({ queryKey: channelKeys.list() });
          toast({ variant: 'success', title: t('notifications.channels.deleted') });
        }}
      />
    </section>
  );
}

/** Name, app, the end of the link, the status and the last post of one channel. */
function ChannelSummary({ channel }: { channel: NotificationChannel }) {
  const { t, formatDateTime } = useI18n();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <span className="wrap-anywhere font-medium text-text">{channel.name}</span>
        {channel.status === 'active' ? (
          <Badge tone="success" icon={CircleCheck}>
            {t('notifications.channels.status.active')}
          </Badge>
        ) : channel.paused_reason === 'failures' ? (
          <Badge tone="danger" icon={TriangleAlert}>
            {t('notifications.channels.status.pausedFailures')}
          </Badge>
        ) : (
          <Badge tone="neutral" icon={Pause}>
            {t('notifications.channels.status.pausedManual')}
          </Badge>
        )}
      </span>
      <span className="text-sm text-muted">
        {t(`notifications.channels.apps.${channel.app}`)} · <bdi dir="ltr">{channel.link_hint}</bdi>
      </span>
      <span className="text-sm text-muted">
        {channel.last_post_at
          ? t(
              channel.last_post_status === 'failed'
                ? 'notifications.channels.lastPostFailed'
                : 'notifications.channels.lastPost',
              { time: formatDateTime(channel.last_post_at) },
            )
          : t('notifications.channels.neverPosted')}
      </span>
      {channel.last_post_status === 'failed' && channel.last_error ? (
        <span className="wrap-anywhere text-sm text-danger-text">{channel.last_error}</span>
      ) : null}
    </div>
  );
}
