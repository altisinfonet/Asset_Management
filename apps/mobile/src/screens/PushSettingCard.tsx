import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '@/i18n';
import type { EnableResult, PushState, Unsupported } from '@/lib/push';
import { ToggleRow } from '@/ui/controls';
import { Banner, Button, Card, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

export interface PushSetting {
  load: () => Promise<PushState>;
  enable: () => Promise<EnableResult>;
  disable: () => Promise<void>;
  /** The phone's settings for this app (a refused permission is changed there). */
  openSettings: () => void;
}

const UNSUPPORTED_TEXT = {
  'expo-go': 'me.push.unsupported.expoGo',
  'no-project': 'me.push.unsupported.noProject',
  platform: 'me.push.unsupported.platform',
} as const satisfies Record<Exclude<Unsupported, 'unavailable'>, string>;

/**
 * "Notifications on this phone" in Me (M6-MOBL-03, ED-95): off by default, explained before anything is asked; the
 * permission is asked only when the person turns it on. Hidden when the server has no phone notifications (self-hosted,
 * `PUSH_ENABLED` off); shown greyed out with the reason where the phone cannot have them (Expo Go on Android, a build
 * without an EAS project).
 */
export function PushSettingCard({ setting }: { setting: PushSetting }) {
  const t = useTheme();
  const i18n = useI18n();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'denied' | 'failed' | null>(null);

  useEffect(() => {
    let cancelled = false;
    setting
      .load()
      .then((s) => {
        if (!cancelled) setState(s);
      })
      .catch(() => {
        // offline: the setting is not shown until the next visit
      });
    return () => {
      cancelled = true;
    };
  }, [setting]);

  if (!state || (state.status === 'unsupported' && state.reason === 'unavailable')) return null;
  const on = state.status === 'on';
  const unsupported = state.status === 'unsupported' ? state.reason : null;

  const toggle = async (value: boolean) => {
    if (busy || unsupported) return;
    setBusy(true);
    setProblem(null);
    try {
      if (value) {
        const result = await setting.enable();
        if (result.status === 'on') setState({ status: 'on' });
        else if (result.status === 'denied') setProblem('denied');
        else if (result.status === 'unsupported') setState(result);
        else setProblem('failed');
      } else {
        await setting.disable();
        setState({ status: 'off' });
      }
    } catch {
      setProblem('failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: t.space[3] }}>
      <View testID="me-push" style={{ opacity: unsupported ? 0.6 : 1 }}>
        <ToggleRow
          label={i18n.t('me.push.title')}
          value={on}
          onValueChange={(value) => void toggle(value)}
          testID="me-push-switch"
        />
      </View>
      <Text muted variant="caption">
        {unsupported && unsupported !== 'unavailable'
          ? i18n.t(UNSUPPORTED_TEXT[unsupported])
          : on
            ? i18n.t('me.push.on')
            : i18n.t('me.push.explain')}
      </Text>
      {problem === 'denied' ? (
        <Banner tone="warning" testID="me-push-denied">
          <View style={{ gap: t.space[2] }}>
            <Text>{i18n.t('me.push.denied')}</Text>
            <Button
              variant="secondary"
              label={i18n.t('common.openSettings')}
              onPress={setting.openSettings}
              testID="me-push-settings"
            />
          </View>
        </Banner>
      ) : null}
      {problem === 'failed' ? (
        <Banner tone="danger" testID="me-push-failed">
          {i18n.t('me.push.failed')}
        </Banner>
      ) : null}
    </Card>
  );
}
