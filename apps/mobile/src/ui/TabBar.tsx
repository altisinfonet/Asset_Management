import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, Text as RNText, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t as translate, useI18n } from '@/i18n';
import { can } from '@/lib/home';
import { brandShadow, Icon, type IconName } from './kit';
import { useTheme } from './theme';

/**
 * The five-tab bar of the redesign (ED-55): Home, Assets, the raised gradient Scan button in the
 * middle, Loaners, Me, each with a line icon and its label (the Scan button is labelled "Scan" for the
 * screen reader). The bar sits in the layout, not over it: the tab screens end above it, so it never
 * covers their content, and it keeps clear of the phone's home indicator (safe area). A tab the person
 * may not use is left out (`tabs`). Every target is at least 48 dp.
 *
 * The bar is laid out as [left group | Scan | right group] (founder report 2026-12-07): the Scan slot
 * takes a fifth of the bar and each group half of the rest, and the tabs of a group share its width
 * evenly. So the Scan button is always exactly in the middle, whichever tabs are hidden (a Viewer has
 * no Loaners tab: Home, Assets | Scan | Me), and with all five tabs every slot is a fifth of the bar as
 * before. A side with no tab stays empty. The screen reader reads the tabs in order, left to right.
 *
 * Right to left (Arabic, step 3 of the plan): the bar is a `row`, which React Native lays out from the right in a
 * right-to-left layout, so the "left" group (Home, Assets) sits on the right, Me on the far left, Scan stays in the
 * middle, and the screen reader reads them right to left: the order follows the reading direction with no code here.
 * `left`/`right` below name the groups in reading order (first/last), not their side on the screen.
 */
export interface TabSpec {
  name: string;
  label: string;
  icon: IconName;
  /** The raised middle button. */
  raised?: boolean;
}

/** The Scan slot's and each side group's share of the bar: 2 : 1 : 2, as five equal slots. */
export const SIDE_FLEX = 2;
export const MIDDLE_FLEX = 1;

/** Splits the tabs around the raised one: those before it go left, those after it right. */
export function splitTabs(tabs: readonly TabSpec[]): {
  left: TabSpec[];
  raised: TabSpec | null;
  right: TabSpec[];
} {
  const at = tabs.findIndex((tab) => tab.raised);
  if (at < 0) {
    // No raised tab: the tabs split as evenly as they can around the empty middle.
    const half = Math.ceil(tabs.length / 2);
    return { left: tabs.slice(0, half), raised: null, right: tabs.slice(half) };
  }
  return { left: tabs.slice(0, at), raised: tabs[at]!, right: tabs.slice(at + 1) };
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
  // re-render when the language changes (the tabs' labels are read at render)
  useI18n();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const groups = splitTabs(tabs);
  const groupStyle: ViewStyle = { flex: SIDE_FLEX, flexDirection: 'row', alignItems: 'center' };

  const renderRaised = (tab: TabSpec) => {
    const focused = tab.name === current;
    return (
      <Pressable
        key={tab.name}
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
    );
  };

  const renderTab = (tab: TabSpec) => {
    const focused = tab.name === current;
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
  };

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
        testID="tabbar"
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
        <View testID="tabbar-left" style={groupStyle}>
          {groups.left.map(renderTab)}
        </View>
        <View testID="tabbar-middle" style={{ flex: MIDDLE_FLEX, alignItems: 'center' }}>
          {groups.raised ? renderRaised(groups.raised) : null}
        </View>
        <View testID="tabbar-right" style={groupStyle}>
          {groups.right.map(renderTab)}
        </View>
      </View>
    </View>
  );
}

/** The tabs in order; Assets needs `asset:read`, Loaners `loaner:checkout`. */
export const ALL_TABS: TabSpec[] = [
  {
    name: 'home',
    get label() {
      return translate('app.tabs.home');
    },
    icon: 'home',
  },
  {
    name: 'assets',
    get label() {
      return translate('app.tabs.assets');
    },
    icon: 'box',
  },
  {
    name: 'scan',
    get label() {
      return translate('app.tabs.scan');
    },
    icon: 'maximize',
    raised: true,
  },
  {
    name: 'loaners',
    get label() {
      return translate('app.tabs.loaners');
    },
    icon: 'repeat',
  },
  {
    name: 'me',
    get label() {
      return translate('app.tabs.me');
    },
    icon: 'user',
  },
];

export function visibleTabs(permissions: readonly string[]): TabSpec[] {
  return ALL_TABS.filter(
    (tab) =>
      (tab.name !== 'assets' || can(permissions, 'asset:read')) &&
      (tab.name !== 'loaners' || can(permissions, 'loaner:checkout')),
  );
}
