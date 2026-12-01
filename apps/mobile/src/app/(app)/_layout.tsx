import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useSession } from '@/lib/session';
import { useTheme } from '@/ui/theme';

/** Signed-in area: bottom tabs Home, Scan, Me (navigation map). Leaving the sign-in leaves this area. */
export default function AppLayout() {
  const { phase } = useSession();
  const t = useTheme();
  if (phase === 'sign-in') return <Redirect href="/sign-in" />;
  if (phase === 'connect') return <Redirect href="/connect" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.primary.text,
        tabBarInactiveTintColor: t.colors.muted,
        tabBarStyle: {
          backgroundColor: t.colors.surface,
          borderTopColor: t.colors.border,
          minHeight: 56,
        },
        tabBarLabelStyle: { fontSize: 13 },
        tabBarIconStyle: { display: 'none' },
      }}
    >
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarAccessibilityLabel: 'Home' }} />
      <Tabs.Screen name="scan" options={{ title: 'Scan', tabBarAccessibilityLabel: 'Scan' }} />
      <Tabs.Screen name="me" options={{ title: 'Me', tabBarAccessibilityLabel: 'Me' }} />
    </Tabs>
  );
}
