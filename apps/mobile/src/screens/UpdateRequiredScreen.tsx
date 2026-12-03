import { useState } from 'react';
import { View } from 'react-native';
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
  const [checking, setChecking] = useState(false);
  const store = !inExpoGo && storeUrl ? storeUrl : null;
  const needed = state.minVersion
    ? `This phone has version ${state.appVersion}. The server needs version ${state.minVersion} or newer.`
    : `This phone has version ${state.appVersion}, which the server no longer accepts.`;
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
            Update required
          </Text>
          <Text style={{ textAlign: 'center' }}>
            Your organisation&apos;s server needs a newer version of Asset Tracker.
          </Text>
          <Text muted style={{ textAlign: 'center' }} testID="update-versions">
            {needed}
          </Text>
        </View>

        {waiting > 0 ? (
          <Banner tone="info" title="Nothing is lost" testID="update-queue">
            {`${waiting} ${waiting === 1 ? 'action is' : 'actions are'} kept on this phone and will be sent after you update.`}
          </Banner>
        ) : null}

        {store ? (
          <Button
            label="Update the app"
            icon="download"
            onPress={() => onOpenStore(store)}
            accessibilityHint="Opens the app's page in the store"
            testID="update-open-store"
          />
        ) : (
          <Card style={{ gap: t.space[2] }}>
            <Text variant="title" style={{ fontSize: 16 }}>
              Update the app
            </Text>
            <Text testID="update-instructions">
              {inExpoGo
                ? 'This app runs in Expo Go. Ask for the newer version of the project, then close Expo Go completely and open the project again (or shake the phone and choose Reload).'
                : 'Install the newer version from the place you got the app (the App Store, Google Play or your organisation), then open it again.'}
            </Text>
          </Card>
        )}
        <Button
          label="Check again"
          variant="secondary"
          icon="refresh-cw"
          loading={checking}
          onPress={() => {
            setChecking(true);
            void onCheckAgain().finally(() => setChecking(false));
          }}
          accessibilityHint="Asks the server again which app version it needs"
          testID="update-check-again"
        />
      </Screen>
    </View>
  );
}
