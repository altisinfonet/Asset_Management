import { useEffect, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import type { OutboxSnapshot } from '@/lib/outbox';
import { useI18n } from '@/i18n';
import { Banner } from './kit';
import { Chip } from './controls';
import { type Tone, useTheme } from './theme';

/**
 * MOB-10 / design system M6: the retry queue's banner on Home and on the asset card. Waiting
 * (warning, **Retry now**, **View**), sending (info), failed (danger, the action and why, **View**),
 * all sent (success, gone after a few seconds). Announced politely. Nothing when the queue is empty.
 * 0.3.6: each state with its icon (no connection, sending, failed, all sent), the reason in caption.
 */
export function OutboxBanner({
  snapshot,
  onRetry,
  onView,
  assetId,
}: {
  snapshot: OutboxSnapshot;
  onRetry: () => void;
  onView: () => void;
  /** Only this asset's actions (on its card). */
  assetId?: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const entries = snapshot.entries.filter((e) => !assetId || e.assetId === assetId);
  const failed = entries.filter((e) => e.state === 'failed');
  const waiting = entries.filter((e) => e.state === 'waiting');
  const [sentShown, setSentShown] = useState(false);
  const sentCount = snapshot.lastSent.length;

  useEffect(() => {
    if (sentCount === 0 || snapshot.draining) return;
    setSentShown(true);
    const timer = setTimeout(() => setSentShown(false), 4000);
    return () => clearTimeout(timer);
  }, [sentCount, snapshot.draining]);

  const actions = (retry: boolean) => (
    <View
      style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap', marginTop: t.space[1] }}
    >
      {retry ? (
        <Chip label={i18n.t('common.retryNow')} onPress={onRetry} testID="outbox-retry" />
      ) : null}
      <Chip label={i18n.t('queue.banner.view')} onPress={onView} testID="outbox-view" />
    </View>
  );

  if (failed.length > 0) {
    const first = failed[0]!;
    return (
      <Banner
        tone="danger"
        title={i18n.t('queue.banner.failed', { count: failed.length })}
        testID="outbox-banner"
      >
        <BodyText tone="danger">
          {i18n.t('queue.banner.failedBody', {
            summary: first.summary,
            reason: first.error?.title ?? i18n.t('queue.refused'),
          })}
        </BodyText>
        {actions(false)}
      </Banner>
    );
  }
  if (waiting.length > 0 && snapshot.draining) {
    return (
      <Banner
        tone="info"
        icon="refresh-cw"
        title={i18n.t('queue.banner.sending', { count: waiting.length })}
        testID="outbox-banner"
      >
        {actions(false)}
      </Banner>
    );
  }
  if (waiting.length > 0) {
    const offline = waiting.some((e) => e.error?.code === 'network');
    return (
      <Banner
        tone="warning"
        icon={offline ? 'wifi-off' : 'clock'}
        title={offline ? i18n.t('queue.banner.noConnection') : i18n.t('queue.title')}
        testID="outbox-banner"
      >
        <BodyText tone="warning">
          {i18n.t('queue.banner.waitingBody', {
            waiting: i18n.t('queue.waiting', { count: waiting.length }),
          })}
        </BodyText>
        {actions(true)}
      </Banner>
    );
  }
  if (sentShown && !assetId) {
    return <Banner tone="success" title={i18n.t('queue.banner.sent')} testID="outbox-banner" />;
  }
  return null;
}

function BodyText({ tone, children }: { tone: Tone; children: string }) {
  const t = useTheme();
  return (
    <RNText style={[t.text.caption, t.font.medium, { color: t.colors[tone].text }]}>
      {children}
    </RNText>
  );
}
