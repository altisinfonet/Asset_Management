import { useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '@/i18n';
import type { AppUpdateState } from '@/lib/app-version';
import { Banner, Button, Card, IconTile, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * Update required (M3-QA-03, ED-56): shown over everything when the server no longer serves this app
 * version. Plain words, the version the phone has and the one needed, and the way to update: the
 * store page (from app config) in a store build; in Expo Go (no store page for this app) how to load
 * the newer version. Actions waiting in the retry queue stay on the phone and are sent after the
 * update. **Check again** asks the server once more (a minimum lowered again lets the app go on).
 */
export function UpdateRequiredScreen({
  state,
  waiting,
  storeUrl,
  inExpoGo,
  onOpenStore,
  onCheckAgain,
}: {
  state: AppUpdateState;
  /** Actions in the retry queue (kept, sent after the update). */
  waiting: number;
  /** This platform's store page; null when not published yet. */
  storeUrl: string | null;
  inExpoGo: boolean;
  onOpenStore: (url: string) => void;
  onCheckAgain: () => Promise<void>;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [checking, setChecking] = useState(false);
  const store = !inExpoGo && storeUrl ? storeUrl : null;
  const needed = state.minVersion
    ? i18n.t('auth.updateRequired.needed', {
        appVersion: state.appVersion,
        minVersion: state.minVersion,
      })
    : i18n.t('auth.updateRequired.neededNoMinimum', { appVersion: state.appVersion });
  return (
    <View
      accessibilityViewIsModal
      style={{ flex: 1, backgroundColor: t.colors.bg }}
      testID="update-required"
    >
      <Screen>
        <View style={{ alignItems: 'center', gap: t.space[3], marginTop: t.space[8] }}>
          <IconTile name="download-cloud" size={72} gradient />
          <Text variant="heading" style={{ textAlign: 'center' }}>
            {i18n.t('auth.updateRequired.title')}
          </Text>
          <Text style={{ textAlign: 'center' }}>{i18n.t('auth.updateRequired.body')}</Text>
          <Text muted style={{ textAlign: 'center' }} testID="update-versions">
            {needed}
          </Text>
        </View>

        {waiting > 0 ? (
          <Banner
            tone="info"
            title={i18n.t('auth.updateRequired.queueTitle')}
            testID="update-queue"
          >
            {i18n.t('auth.updateRequired.queueBody', { count: waiting })}
          </Banner>
        ) : null}

        {store ? (
          <Button
            label={i18n.t('auth.updateRequired.update')}
            icon="download"
            onPress={() => onOpenStore(store)}
            accessibilityHint={i18n.t('auth.updateRequired.updateHint')}
            testID="update-open-store"
          />
        ) : (
          <Card style={{ gap: t.space[2] }}>
            <Text variant="title" style={{ fontSize: 16 }}>
              {i18n.t('auth.updateRequired.howTitle')}
            </Text>
            <Text testID="update-instructions">
              {inExpoGo
                ? i18n.t('auth.updateRequired.expoGo')
                : i18n.t('auth.updateRequired.store')}
            </Text>
          </Card>
        )}
        <Button
          label={i18n.t('auth.updateRequired.checkAgain')}
          variant="secondary"
          icon="refresh-cw"
          loading={checking}
          onPress={() => {
            setChecking(true);
            void onCheckAgain().finally(() => setChecking(false));
          }}
          accessibilityHint={i18n.t('auth.updateRequired.checkAgainHint')}
          testID="update-check-again"
        />
      </Screen>
    </View>
  );
}
