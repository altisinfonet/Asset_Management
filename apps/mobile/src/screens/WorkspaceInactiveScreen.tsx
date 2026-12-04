import { useState } from 'react';
import { View } from 'react-native';
import { Button, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * The organisation of this sign-in is suspended (`403 tenant-inactive`, ED-58, B.60): the plain reason and
 * Sign out, in the words of the web, never a network error. The sign-in is kept, so when the app comes back to
 * the front after a reactivation the signed-in area returns by itself.
 */
export function WorkspaceInactiveScreen({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  return (
    <Screen scroll={false} testID="workspace-inactive">
      <View style={{ flex: 1, justifyContent: 'center', gap: t.space[4] }}>
        <Text variant="heading">This workspace is not active</Text>
        <Text muted>Contact your administrator.</Text>
        <Button
          label="Sign out"
          icon="log-out"
          loading={busy}
          onPress={() => {
            setBusy(true);
            void onSignOut().finally(() => setBusy(false));
          }}
          testID="inactive-sign-out"
        />
      </View>
    </Screen>
  );
}
