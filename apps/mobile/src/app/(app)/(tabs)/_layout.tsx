import { Tabs } from 'expo-router/js-tabs';
import { useSession } from '@/lib/session';
import { useTheme } from '@/ui/theme';

/**
 * Bottom tabs Home, Scan, Me (navigation map), inside the signed-in area of `(app)/_layout`. A tab
 * switch checks the sign-in with the server, so one ended from the web shows the sign-in screen at once.
 */
export default function TabsLayout() {
  const { check } = useSession();
  const t = useTheme();
  return (
    <Tabs
      // Each tab switch asks the server whether the sign-in still holds (checklist step 15).
      screenListeners={{ tabPress: () => void check() }}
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
