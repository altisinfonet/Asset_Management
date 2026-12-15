import { useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { type Translator, useI18n } from '@/i18n';
import type { ActionKind } from '@/lib/actions';
import type { OutboxEntry } from '@/lib/outbox';
import type { OutboxValue } from '@/lib/outbox-context';
import {
  alpha,
  BackLink,
  Banner,
  Button,
  Card,
  Icon,
  type IconName,
  Screen,
  SectionLabel,
  Text,
} from '@/ui/kit';
import { type Theme, useTheme } from '@/ui/theme';
import { instantTime } from '@/lib/time-zone';

/**
 * MOB-10's queue sheet (M3-FLOW-03): the actions saved on this phone that have not reached the server,
 * oldest first, with when they were made, their state and why the last try did not go through;
 * **Retry now** for all, **Discard** per action (asked twice), **Open the asset**. Restyled in 0.3.6:
 * each action a card with an icon tile tinted by its kind, the tag in mono, a failed one outlined rose.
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
  const i18n = useI18n();
  const { entries, draining } = outbox.snapshot;
  const [confirm, setConfirm] = useState<string | null>(null);
  const shown = entries.filter((e) => e.state !== 'sending');

  return (
    <Screen testID="queue-screen">
      <View style={{ gap: t.space[1] }}>
        <BackLink
          label={i18n.t('common.back')}
          accessibilityLabel={i18n.t('common.back')}
          onPress={onBack}
          testID="queue-back"
        />
        <Text variant="heading">{i18n.t('queue.title')}</Text>
      </View>

      {shown.length === 0 ? (
        <Banner tone="success" title={i18n.t('queue.empty.title')} testID="queue-empty">
          {i18n.t('queue.empty.body')}
        </Banner>
      ) : (
        <Text muted variant="caption">
          {i18n.t('queue.intro')}
        </Text>
      )}

      {shown.length > 0 ? (
        <SectionLabel>{i18n.t('queue.section', { count: shown.length })}</SectionLabel>
      ) : null}

      {shown.map((entry, i) => {
        const failed = entry.state === 'failed';
        const look = failed
          ? { icon: 'alert-circle' as IconName, tone: t.colors.danger }
          : kindLook(t, entry.kind);
        return (
          <Card
            key={entry.id}
            style={{
              gap: t.space[3],
              padding: 14,
              borderColor: failed ? alpha(t.colors.danger.text, 0.45) : t.colors.border,
            }}
          >
            <View
              testID={`queue-item-${i}`}
              style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}
            >
              <KindTile icon={look.icon} bg={look.tone.subtle} fg={look.tone.text} />
              <View style={{ flex: 1, gap: 2 }}>
                <Summary entry={entry} />
                <Text muted variant="caption">
                  {savedText(i18n, entry, now())}
                </Text>
                {entry.photos.length > 0 ? (
                  <Text muted variant="caption">
                    {i18n.t('queue.item.photos', { count: entry.photos.length })}
                  </Text>
                ) : null}
                <Text
                  variant="caption"
                  testID={`queue-item-${i}-state`}
                  style={{
                    ...t.font.medium,
                    color: failed ? t.colors.danger.text : t.colors.warning.text,
                  }}
                >
                  {failed
                    ? i18n.t('queue.item.failed', {
                        title: entry.error?.title ?? i18n.t('queue.refused'),
                        body: entry.error?.body ?? '',
                      })
                    : entry.error
                      ? i18n.t('queue.item.waitingBecause', { title: entry.error.title })
                      : i18n.t('queue.item.waiting')}
                </Text>
              </View>
            </View>
            {confirm === entry.id ? (
              <View style={{ gap: t.space[2] }}>
                <Text>
                  {failed
                    ? i18n.t('queue.item.confirmFailed')
                    : i18n.t('queue.item.confirmWaiting')}
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: t.space[2],
                    flexWrap: 'wrap',
                    justifyContent: 'flex-end',
                  }}
                >
                  <Button
                    label={i18n.t('common.discard')}
                    variant="danger"
                    size="regular"
                    icon="trash-2"
                    onPress={() => {
                      setConfirm(null);
                      void outbox.discard(entry.id);
                    }}
                    testID={`queue-item-${i}-confirm`}
                  />
                  <Button
                    label={i18n.t('common.keep')}
                    variant="secondary"
                    size="regular"
                    onPress={() => setConfirm(null)}
                  />
                </View>
              </View>
            ) : (
              <View
                style={{
                  flexDirection: 'row',
                  gap: t.space[2],
                  flexWrap: 'wrap',
                  justifyContent: 'flex-end',
                }}
              >
                {entry.labelCode ? (
                  <Button
                    label={i18n.t('queue.item.openAsset')}
                    variant="ghost"
                    size="regular"
                    onPress={() => onOpenAsset(entry.labelCode!)}
                  />
                ) : null}
                <Button
                  label={i18n.t('common.discard')}
                  variant="secondary"
                  size="regular"
                  onPress={() => setConfirm(entry.id)}
                  testID={`queue-item-${i}-discard`}
                />
              </View>
            )}
          </Card>
        );
      })}

      {shown.some((e) => e.state === 'waiting') ? (
        <Button
          label={i18n.t('common.retryNow')}
          icon="refresh-cw"
          onPress={() => void outbox.drain()}
          loading={draining}
          testID="queue-retry"
        />
      ) : null}
    </Screen>
  );
}

/** The action's words, its asset tag in JetBrains Mono ("Check out AT-00511 to A. Chen"). */
function Summary({ entry }: { entry: OutboxEntry }) {
  const t = useTheme();
  const tag = entry.assetTag;
  const at = tag ? entry.summary.indexOf(tag) : -1;
  const style = [t.text.body, t.font.semibold, { color: t.colors.text, fontSize: 15 }];
  if (at < 0) return <RNText style={style}>{entry.summary}</RNText>;
  return (
    <RNText style={style}>
      {entry.summary.slice(0, at)}
      <RNText style={t.font.monoSemibold}>{tag}</RNText>
      {entry.summary.slice(at + tag.length)}
    </RNText>
  );
}

/** The tile before an action: a line icon on its kind's tint. Decorative (the summary says it). */
function KindTile({ icon, bg, fg }: { icon: IconName; bg: string; fg: string }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 36,
        aspectRatio: 1,
        borderRadius: 10,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={18} color={fg} />
    </View>
  );
}

function kindLook(t: Theme, kind: ActionKind): { icon: IconName; tone: Theme['colors']['info'] } {
  switch (kind) {
    case 'checkout':
      return { icon: 'log-out', tone: t.colors.violet };
    case 'checkin':
    case 'return':
      return { icon: 'log-in', tone: t.colors.success };
    case 'transfer':
      return { icon: 'repeat', tone: t.colors.info };
    case 'loan':
    case 'loan-next':
      return { icon: 'share', tone: t.colors.info };
    case 'repair':
    case 'repair-close':
      return { icon: 'tool', tone: t.colors.warning };
    case 'create':
      return { icon: 'plus-square', tone: t.colors.violet };
    default:
      return { icon: 'clipboard', tone: t.colors.info };
  }
}

function savedText(i18n: Translator, entry: OutboxEntry, now: number): string {
  const minutes = Math.max(0, Math.round((now - entry.createdAt) / 60_000));
  if (minutes < 1) return i18n.t('queue.item.savedJustNow');
  if (minutes < 60) return i18n.t('queue.item.savedMinutesAgo', { minutes });
  // ED-84: the person's effective zone (the device's before the session loaded it)
  return i18n.t('queue.item.savedAt', { time: instantTime(entry.createdAt) });
}
