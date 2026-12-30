import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useI18n } from '@/i18n';
import { useOutbox } from '@/lib/outbox-context';
import { usePushNotifications } from '@/lib/push-native';
import { useSession } from '@/lib/session';
import { useSupportEmail } from '@/lib/support-address';
import { WorkspaceInactiveScreen } from '@/screens/WorkspaceInactiveScreen';
import { Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * Signed-in area: the five tabs (Home, Assets, Scan, Loaners, Me; ED-55) and, above them, the asset card (MOB-03) that a scan
 * opens; Back from the card returns to the scanner. Above the card, the custody sheet (MOB-04, MOB-05,
 * a modal), the repair sheet (MOB-08, a modal), quick-create (MOB-09, a modal), the loaner pools and
 * their quick flows (MOB-07), a person and their licences (0.5.1), the stocktakes (MOB-06) and the retry queue (MOB-10). Leaving the sign-in leaves this whole area.
 * While the phone switches organisation (M4-TOPS-02, ED-59) a wait screen replaces the whole stack, so
 * every screen of the previous organisation, and what it held in memory, is gone. While the organisation is
 * suspended (ED-58) "This workspace is not active" with Sign out replaces it too. A tapped phone notification
 * (M6-MOBL-03, ED-95) opens the asset card it is about, else Home.
 */
export default function SignedInLayout() {
  const { phase, workspaceInactive, signOut, api, server } = useSession();
  // M6-MOBL-03 (ED-95): phone notifications (only while the person turned them on): the token again, the taps
  usePushNotifications(phase === 'signed-in' && !workspaceInactive ? api : null);
  // ED-101: read once after the start, so Help knows the operator's support address without a connection too
  useSupportEmail(server?.url);
  const queued = useOutbox().snapshot.entries.length;
  const t = useTheme();
  const i18n = useI18n();
  if (phase === 'sign-in') return <Redirect href="/sign-in" />;
  // ED-58 (B.60): the organisation is suspended; its screens give way to the plain reason and Sign out.
  if (workspaceInactive && phase === 'signed-in')
    return <WorkspaceInactiveScreen onSignOut={signOut} queued={queued} />;
  if (phase === 'switching') {
    return (
      <View
        testID="switching-organisation"
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: t.space[3],
          backgroundColor: t.colors.bg,
        }}
      >
        <ActivityIndicator
          accessibilityLabel={i18n.t('app.switching.title')}
          color={t.colors.primary.solid}
        />
        <Text muted>{i18n.t('app.switching.title')}</Text>
      </View>
    );
  }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="asset/[code]" />
      <Stack.Screen name="custody/[code]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="repair/[code]" options={{ presentation: 'modal' }} />
      <Stack.Screen name="create" options={{ presentation: 'modal' }} />
      <Stack.Screen name="loan-desk" />
      <Stack.Screen name="hand-over/[assignment]" />
      <Stack.Screen name="person/[id]" />
      <Stack.Screen name="queue" />
      <Stack.Screen name="help" />
      <Stack.Screen name="stocktakes" />
      <Stack.Screen name="stocktake-new" />
      <Stack.Screen name="stocktake/[id]" />
    </Stack>
  );
}
