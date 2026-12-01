import { Redirect, Stack } from 'expo-router';
import { useSession } from '@/lib/session';
import { useTheme } from '@/ui/theme';

/**
 * Signed-in area: the bottom tabs (Home, Scan, Me) and, above them, the asset card (MOB-03) that a scan
 * opens; Back from the card returns to the scanner. Leaving the sign-in leaves this whole area.
 */
export default function SignedInLayout() {
  const { phase } = useSession();
  const t = useTheme();
  if (phase === 'sign-in') return <Redirect href="/sign-in" />;
  if (phase === 'connect') return <Redirect href="/connect" />;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.colors.bg } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="asset/[code]" />
    </Stack>
  );
}
