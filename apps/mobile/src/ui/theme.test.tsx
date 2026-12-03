import { tokens } from '@assettracker/ui-tokens';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import * as ReactNative from 'react-native';
import { Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  ACCENTS,
  accentColumns,
  loadAccent,
  loadThemePreference,
  parseAccent,
  parsePreference,
  saveAccent,
  saveThemePreference,
  useThemePreferenceState,
} from '@/lib/theme-preference';
import { KEYS, type KeyValueStore } from '@/lib/storage';
import { ALL_TABS, TabBar, visibleTabs } from './TabBar';
import {
  resolveScheme,
  themeFor,
  ThemeProvider,
  type ThemePreference,
  useTheme,
  useThemePreference,
} from './theme';

function memoryStore(
  initial: Record<string, string> = {},
): KeyValueStore & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get: async (k) => map.get(k) ?? null,
    set: async (k, v) => {
      map.set(k, v);
    },
    remove: async (k) => {
      map.delete(k);
    },
  };
}

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

describe('the theme (ED-55)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('reads the phone palette of each scheme', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const t = themeFor(scheme);
      const c = tokens.mobile.color[scheme];
      expect(t.colors.bg).toBe(c.bg);
      expect(t.colors.text).toBe(c.text);
      expect(t.colors.primary.solid).toBe(c.accent.solid);
      expect(t.gradient.brand).toEqual([c.brand.start, c.brand.end]);
      expect(t.colors.violet.text).toBe(c.violet.text);
    }
    expect(themeFor('dark').colors.bg).toBe('#1F2440');
  });

  it('uses Inter once loaded and the system font with the weight until then', () => {
    expect(themeFor('dark', true).font.semibold).toEqual({ fontFamily: 'Inter_600SemiBold' });
    expect(themeFor('dark', false).font.semibold).toEqual({ fontWeight: '600' });
    expect(themeFor('dark', true).font.mono).toEqual({ fontFamily: 'JetBrainsMono_500Medium' });
  });

  it('System follows the phone; Light and Dark ignore it', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', 'light')).toBe('light');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });

  it('a change of the choice applies at once to everything under the provider', async () => {
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('light');
    function Probe() {
      const t = useTheme();
      const pref = useThemePreference();
      return (
        <>
          <RNText testID="scheme">{`${pref?.preference}:${t.scheme}:${t.colors.bg}`}</RNText>
          <ReactNative.Pressable
            accessibilityRole="button"
            accessibilityLabel="dark"
            onPress={() => pref?.setPreference('dark')}
          />
        </>
      );
    }
    function App() {
      const [preference, setPreference] = useState<ThemePreference>('system');
      return (
        <ThemeProvider preference={preference} setPreference={setPreference}>
          <Probe />
        </ThemeProvider>
      );
    }
    await render(<App />);
    expect(screen.getByTestId('scheme').props.children).toBe(
      `system:light:${tokens.mobile.color.light.bg}`,
    );
    await fireEvent.press(screen.getByLabelText('dark'));
    expect(screen.getByTestId('scheme').props.children).toBe(
      `dark:dark:${tokens.mobile.color.dark.bg}`,
    );
  });

  it('outside a provider the theme follows the phone', async () => {
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('dark');
    function Probe() {
      return <RNText testID="bg">{useTheme().colors.bg}</RNText>;
    }
    await render(<Probe />);
    expect(screen.getByTestId('bg').props.children).toBe(tokens.mobile.color.dark.bg);
  });
});

describe('the stored choice', () => {
  it('defaults to System; keeps Light or Dark; System removes the key', async () => {
    const store = memoryStore();
    expect(await loadThemePreference(store)).toBe('system');
    await saveThemePreference('dark', store);
    expect(store.map.get(KEYS.theme)).toBe('dark');
    expect(await loadThemePreference(store)).toBe('dark');
    await saveThemePreference('system', store);
    expect(store.map.has(KEYS.theme)).toBe(false);
    expect(parsePreference('purple')).toBe('system');
  });

  it('a store that fails reads as System', async () => {
    const broken: KeyValueStore = {
      get: async () => {
        throw new Error('locked');
      },
      set: async () => undefined,
      remove: async () => undefined,
    };
    expect(await loadThemePreference(broken)).toBe('system');
  });

  it('the hook starts at System, picks up the stored value and writes a change', async () => {
    const store = memoryStore({ [KEYS.theme]: 'light' });
    let api: ReturnType<typeof useThemePreferenceState> | null = null;
    function Probe() {
      api = useThemePreferenceState(store);
      return null;
    }
    await render(<Probe />);
    await waitFor(() => expect(api!.preference).toBe('light'));
    await act(async () => api!.setPreference('dark'));
    expect(api!.preference).toBe('dark');
    expect(store.map.get(KEYS.theme)).toBe('dark');
  });
});

describe('the stored accent colour', () => {
  it('defaults to Violet-pink; keeps another preset; Violet-pink removes the key', async () => {
    const store = memoryStore();
    expect(await loadAccent(store)).toBe('violet-pink');
    await saveAccent('teal', store);
    expect(store.map.get(KEYS.accent)).toBe('teal');
    expect(await loadAccent(store)).toBe('teal');
    await saveAccent('violet-pink', store);
    expect(store.map.has(KEYS.accent)).toBe(false);
    expect(parseAccent('magenta')).toBe('violet-pink');
  });

  it('every value a phone stored before the three new presets still loads; the new ones persist', async () => {
    // The stored format (`at.accent.v1` = the preset name) did not change with the eight presets.
    for (const old of ['teal', 'blue', 'orange', 'green'] as const) {
      expect(await loadAccent(memoryStore({ [KEYS.accent]: old }))).toBe(old);
    }
    expect(await loadAccent(memoryStore())).toBe('violet-pink');
    for (const added of ['rose', 'purple', 'graphite'] as const) {
      const store = memoryStore();
      await saveAccent(added, store);
      expect(store.map.get(KEYS.accent)).toBe(added);
      expect(await loadAccent(store)).toBe(added);
    }
    expect(ACCENTS.map((a) => a.value)).toEqual(Object.keys(tokens.mobile.accents));
    expect(ACCENTS).toHaveLength(8);
  });

  it('the accent grid has four columns, two on a narrow phone or with large text', () => {
    expect(accentColumns(393, 1)).toBe(4);
    expect(accentColumns(360, 1.3)).toBe(4);
    expect(accentColumns(359, 1)).toBe(2);
    expect(accentColumns(430, 1.35)).toBe(2);
    for (const columns of [accentColumns(393, 1), accentColumns(320, 2)])
      expect(ACCENTS.length % columns).toBe(0);
  });

  it('the hook picks up the stored accent and writes a change', async () => {
    const store = memoryStore({ [KEYS.accent]: 'green' });
    let api: ReturnType<typeof useThemePreferenceState> | null = null;
    function Probe() {
      api = useThemePreferenceState(store);
      return null;
    }
    await render(<Probe />);
    await waitFor(() => expect(api!.accent).toBe('green'));
    await act(async () => api!.setAccent('orange'));
    expect(store.map.get(KEYS.accent)).toBe('orange');
  });
});

describe('the tab bar', () => {
  it('shows Assets for asset:read and Loaners for loaner:checkout only', () => {
    const names = (p: string[]) => visibleTabs(p).map((t) => t.name);
    expect(names(['*'])).toEqual(['home', 'assets', 'scan', 'loaners', 'me']);
    expect(names(['asset:read'])).toEqual(['home', 'assets', 'scan', 'me']);
    expect(names(['asset:read', 'loaner:checkout'])).toEqual([
      'home',
      'assets',
      'scan',
      'loaners',
      'me',
    ]);
    expect(names([])).toEqual(['home', 'scan', 'me']);
    expect(ALL_TABS.find((t) => t.raised)?.name).toBe('scan');
  });

  it('every tab is labelled, says whether it is current and is at least 44 pt; a press names the tab', async () => {
    const onPress = jest.fn();
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <TabBar tabs={ALL_TABS} current="assets" onPress={onPress} />
      </SafeAreaProvider>,
    );
    for (const tab of ALL_TABS) {
      const el = screen.getByRole('tab', { name: tab.label });
      expect(el.props.accessibilityState).toEqual({ selected: tab.name === 'assets' });
      const style = ReactNative.StyleSheet.flatten(el.props.style) as { minHeight?: number };
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'Scan' }));
    expect(onPress).toHaveBeenCalledWith('scan');
  });
});
