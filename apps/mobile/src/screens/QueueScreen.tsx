import { useState } from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import type { OutboxEntry } from '@/lib/outbox';
import type { OutboxValue } from '@/lib/outbox-context';
import { Chip } from '@/ui/controls';
import { Banner, Button, Card, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * MOB-10's queue sheet (M3-FLOW-03): the actions saved on this phone that have not reached the server,
 * oldest first, with when they were made, their state and why the last try did not go through;
 * **Retry now** for all, **Discard** per action (asked twice), **Open the asset**.
 */
export function QueueScreen({
  outbox,
  onBack,
  onOpenAsset,
  now = Date.now,
}: {
  outbox: OutboxValue;
  onBack: () => void;
  onOpenAsset: (code: string) => void;
  now?: () => number;
}) {
  const t = useTheme();
  const { entries, draining } = outbox.snapshot;
  const [confirm, setConfirm] = useState<string | null>(null);
  const shown = entries.filter((e) => e.state !== 'sending');

  return (
    <Screen testID="queue-screen">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          testID="queue-back"
          style={{ minHeight: t.size.touch, minWidth: t.size.touch, justifyContent: 'center' }}
        >
          <RNText
            style={[t.text.body, { color: t.colors.primary.text, fontWeight: t.weight.semibold }]}
          >
            ‹ Back
          </RNText>
        </Pressable>
        <Text variant="title">Waiting to send</Text>
      </View>

      {shown.length === 0 ? (
        <Banner tone="success" title="Nothing waiting" testID="queue-empty">
          Every action has reached the server.
        </Banner>
      ) : (
        <>
          <Text muted>
            These actions are saved on this phone and are sent by themselves when the connection is
            back. Sending one again never applies it twice.
          </Text>
          {shown.some((e) => e.state === 'waiting') ? (
            <Button
              label="Retry now"
              onPress={() => void outbox.drain()}
              loading={draining}
              testID="queue-retry"
            />
          ) : null}
        </>
      )}

      {shown.map((entry, i) => (
        <Card key={entry.id}>
          <View testID={`queue-item-${i}`} style={{ gap: t.space[1] }}>
            <Text variant="title">{entry.summary}</Text>
            <Text muted variant="caption">{`Saved ${age(entry, now())}`}</Text>
            {entry.photos.length > 0 ? (
              <Text muted variant="caption">
                {`${entry.photos.length} ${entry.photos.length === 1 ? 'photo' : 'photos'}`}
              </Text>
            ) : null}
            <Text
              testID={`queue-item-${i}-state`}
              style={{
                color: entry.state === 'failed' ? t.colors.danger.text : t.colors.warning.text,
              }}
            >
              {entry.state === 'failed'
                ? `Failed: ${entry.error?.title ?? 'refused'}. ${entry.error?.body ?? ''}`
                : `Waiting to send${entry.error ? `: ${entry.error.title}` : ''}.`}
            </Text>
          </View>
          {confirm === entry.id ? (
            <View style={{ gap: t.space[2] }}>
              <Text>
                {entry.state === 'failed'
                  ? 'Discard this action? It was not applied.'
                  : 'Discard this action? If it already reached the server before the connection dropped, it stays done there: check the asset.'}
              </Text>
              <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
                <Button
                  label="Discard"
                  variant="danger"
                  size="regular"
                  onPress={() => {
                    setConfirm(null);
                    void outbox.discard(entry.id);
                  }}
                  testID={`queue-item-${i}-confirm`}
                />
                <Button
                  label="Keep"
                  variant="secondary"
                  size="regular"
                  onPress={() => setConfirm(null)}
                />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
              {entry.labelCode ? (
                <Chip label="Open the asset" onPress={() => onOpenAsset(entry.labelCode!)} />
              ) : null}
              <Chip
                label="Discard"
                onPress={() => setConfirm(entry.id)}
                testID={`queue-item-${i}-discard`}
              />
            </View>
          )}
        </Card>
      ))}
    </Screen>
  );
}

function age(entry: OutboxEntry, now: number): string {
  const minutes = Math.max(0, Math.round((now - entry.createdAt) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const d = new Date(entry.createdAt);
  return `at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
