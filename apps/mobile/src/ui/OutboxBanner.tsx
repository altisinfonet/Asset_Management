import { useEffect, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import type { OutboxSnapshot } from '@/lib/outbox';
import { waitingText } from '@/lib/outbox';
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
      {retry ? <Chip label="Retry now" onPress={onRetry} testID="outbox-retry" /> : null}
      <Chip label="View" onPress={onView} testID="outbox-view" />
    </View>
  );

  if (failed.length > 0) {
    const first = failed[0]!;
    return (
      <Banner
        tone="danger"
        title={`${failed.length} ${failed.length === 1 ? 'action' : 'actions'} failed`}
        testID="outbox-banner"
      >
        <BodyText tone="danger">{`${first.summary}: ${first.error?.title ?? 'refused'}.`}</BodyText>
        {actions(false)}
      </Banner>
    );
  }
  if (waiting.length > 0 && snapshot.draining) {
    return (
      <Banner
        tone="info"
        icon="refresh-cw"
        title={`Sending ${waitingText(waiting.length).replace(' waiting to send', '')}…`}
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
        title={offline ? 'No connection' : 'Waiting to send'}
        testID="outbox-banner"
      >
        <BodyText tone="warning">{`${waitingText(waiting.length)}.`}</BodyText>
        {actions(true)}
      </Banner>
    );
  }
  if (sentShown && !assetId) {
    return <Banner tone="success" title="All sent." testID="outbox-banner" />;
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
