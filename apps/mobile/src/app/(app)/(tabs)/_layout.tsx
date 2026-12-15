import { Tabs } from 'expo-router/js-tabs';
import { useI18n } from '@/i18n';
import { useSession } from '@/lib/session';
import { TabBar, visibleTabs } from '@/ui/TabBar';
import { useTheme } from '@/ui/theme';

/**
 * The five tabs of the redesign (ED-55): Home, Assets, the raised Scan button, Loaners, Me, inside the
 * signed-in area of `(app)/_layout`. A tab the person's role can never use is not shown and cannot be
 * opened: Assets needs `asset:read`, Loaners `loaner:checkout` (the same rule as Home's Loaner pool).
 * A tab switch checks the sign-in with the server, so one ended from the web shows the sign-in screen
 * at once.
 */
export default function TabsLayout() {
  const { check, me } = useSession();
  const t = useTheme();
  const i18n = useI18n();
  const tabs = visibleTabs(me?.permissions ?? []);
  const shown = new Set(tabs.map((tab) => tab.name));
  return (
    <Tabs
      // Each tab switch asks the server whether the sign-in still holds (checklist step 15).
      screenListeners={{ tabPress: () => void check() }}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: t.colors.bg },
      }}
      // The redesign's own bar; it emits tabPress like the stock one, so the listener above still runs.
      tabBar={({ state, emitter, navigateToTab }) => {
        const current = state.routes[state.index]?.name ?? 'home';
        return (
          <TabBar
            tabs={tabs}
            current={current}
            onPress={(name) => {
              const route = state.routes.find((r) => r.name === name);
              if (!route) return;
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!event.defaultPrevented && name !== current) navigateToTab(route.key);
            }}
          />
        );
      }}
    >
      <Tabs.Screen name="home" options={{ title: i18n.t('app.tabs.home') }} />
      <Tabs.Screen
        name="assets"
        options={{
          title: i18n.t('app.tabs.assets'),
          ...(shown.has('assets') ? {} : { href: null }),
        }}
      />
      <Tabs.Screen name="scan" options={{ title: i18n.t('app.tabs.scan') }} />
      <Tabs.Screen
        name="loaners"
        options={{
          title: i18n.t('app.tabs.loaners'),
          ...(shown.has('loaners') ? {} : { href: null }),
        }}
      />
      <Tabs.Screen name="me" options={{ title: i18n.t('app.tabs.me') }} />
    </Tabs>
  );
}
