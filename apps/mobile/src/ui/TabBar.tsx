import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, Text as RNText, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { can } from '@/lib/home';
import { brandShadow, Icon, type IconName } from './kit';
import { useTheme } from './theme';

/**
 * The five-tab bar of the redesign (ED-55): Home, Assets, the raised gradient Scan button in the
 * middle, Loaners, Me, each with a line icon and its label (the Scan button is labelled "Scan" for the
 * screen reader). The bar sits in the layout, not over it: the tab screens end above it, so it never
 * covers their content, and it keeps clear of the phone's home indicator (safe area). A tab the person
 * may not use is left out (`tabs`). Every target is at least 44 pt.
 */
export interface TabSpec {
  name: string;
  label: string;
  icon: IconName;
  /** The raised middle button. */
  raised?: boolean;
}

export function TabBar({
  tabs,
  current,
  onPress,
}: {
  tabs: TabSpec[];
  current: string;
  onPress: (name: string) => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        backgroundColor: t.colors.bg,
        paddingHorizontal: t.space[3],
        paddingTop: t.space[2],
        paddingBottom: Math.max(insets.bottom, t.space[3]),
      }}
    >
      <View
        accessibilityRole="tablist"
        style={{
          minHeight: t.size.tabBar,
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: t.radius.hero,
          backgroundColor: t.colors.surface,
          borderColor: t.colors.border,
          borderWidth: 1,
          shadowColor: '#000000',
          shadowOpacity: t.scheme === 'dark' ? 0.45 : 0.08,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 8 },
          elevation: 6,
        }}
      >
        {tabs.map((tab) => {
          const focused = tab.name === current;
          if (tab.raised) {
            return (
              <View key={tab.name} style={{ flex: 1, alignItems: 'center' }}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={tab.label}
                  accessibilityState={{ selected: focused }}
                  onPress={() => onPress(tab.name)}
                  testID={`tab-${tab.name}`}
                  style={({ pressed }) => [
                    {
                      width: t.size.fab,
                      minHeight: t.size.fab,
                      marginTop: -30,
                      borderRadius: t.radius.hero,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: t.colors.brand.start,
                      borderWidth: 4,
                      borderColor: focused ? t.colors.primary.solid : t.colors.bg,
                      opacity: pressed ? 0.85 : 1,
                    },
                    brandShadow(t),
                  ]}
                >
                  <LinearGradient
                    colors={t.gradient.brand}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[StyleSheet.absoluteFill, { borderRadius: t.radius.hero - 4 }]}
                    pointerEvents="none"
                  />
                  <Icon name={tab.icon} size={26} color={t.colors.brand.on} />
                </Pressable>
              </View>
            );
          }
          const color = focused ? t.colors.primary.text : t.colors.muted;
          return (
            <Pressable
              key={tab.name}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: focused }}
              onPress={() => onPress(tab.name)}
              testID={`tab-${tab.name}`}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 52,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Icon name={tab.icon} size={22} color={color} />
              <RNText
                style={[
                  focused ? t.font.semibold : t.font.medium,
                  { color, fontSize: 11, lineHeight: 14 },
                ]}
              >
                {tab.label}
              </RNText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** The tabs in order; Assets needs `asset:read`, Loaners `loaner:checkout`. */
export const ALL_TABS: TabSpec[] = [
  { name: 'home', label: 'Home', icon: 'home' },
  { name: 'assets', label: 'Assets', icon: 'box' },
  { name: 'scan', label: 'Scan', icon: 'maximize', raised: true },
  { name: 'loaners', label: 'Loaners', icon: 'repeat' },
  { name: 'me', label: 'Me', icon: 'user' },
];

export function visibleTabs(permissions: readonly string[]): TabSpec[] {
  return ALL_TABS.filter(
    (tab) =>
      (tab.name !== 'assets' || can(permissions, 'asset:read')) &&
      (tab.name !== 'loaners' || can(permissions, 'loaner:checkout')),
  );
}
