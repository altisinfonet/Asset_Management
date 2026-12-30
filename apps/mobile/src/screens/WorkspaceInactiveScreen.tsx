import { useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '@/i18n';
import { confirmSignOut } from '@/ui/confirm-sign-out';
import { Button, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * The organisation of this sign-in is suspended (`403 tenant-inactive`, ED-58, B.60): the plain reason and
 * Sign out, in the words of the web, never a network error. The sign-in is kept, so when the app comes back to
 * the front after a reactivation the signed-in area returns by itself.
 */
export function WorkspaceInactiveScreen({
  onSignOut,
  queued = 0,
}: {
  onSignOut: () => Promise<void>;
  /** Actions in the retry queue: Sign out deletes them, so it asks first. */
  queued?: number;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Screen scroll={false} testID="workspace-inactive">
      <View style={{ flex: 1, justifyContent: 'center', gap: t.space[4] }}>
        <Text variant="heading">{i18n.t('auth.workspaceInactive.title')}</Text>
        <Text muted>{i18n.t('auth.workspaceInactive.body')}</Text>
        <Button
          label={i18n.t('common.signOut')}
          icon="log-out"
          loading={busy}
          onPress={() =>
            confirmSignOut(i18n, queued, () => {
              setBusy(true);
              void onSignOut().finally(() => setBusy(false));
            })
          }
          testID="inactive-sign-out"
        />
      </View>
    </Screen>
  );
}
