import { tokens } from '@assettracker/ui-tokens';
import { createContext, createElement, type ReactNode, useContext, useMemo } from 'react';
import { type TextStyle, useColorScheme } from 'react-native';

/**
 * The app's theme (0.3.6 redesign, ED-55), built from the phone's own palette in the design tokens
 * (`tokens.mobile`, generated from docs/design/tokens.json; the web never reads it): dark navy with a
 * violet-to-pink gradient for primary actions and a mint accent, and a matching light scheme. Spacing
 * and the touch sizes still come from the shared tokens: body text 16, controls at least 44 pt,
 * primary actions 52 pt.
 *
 * The scheme follows the person's choice on the Me screen (System / Light / Dark, `ThemeProvider`),
 * and so does the accent preset (the brand gradient and the accent; status colours never change);
 * without a provider (unit tests of a single screen) it follows the phone's appearance.
 */
export type SchemeName = 'light' | 'dark';
export type ThemePreference = 'system' | SchemeName;
/**
 * The accent colour presets (Me, Appearance): the brand gradient and the accent; status colours stay.
 * The eight names are the keys of `tokens.mobile.accents` (docs/design/tokens.json); the stored value is
 * the name, so a phone that kept one of the first five (0.3.6) still loads it.
 */
export type AccentName = keyof typeof tokens.mobile.accents;
export const DEFAULT_ACCENT: AccentName = 'violet-pink';

type Weight = 'regular' | 'medium' | 'semibold' | 'bold';

/** Font families loaded by the root layout (expo-font with @expo-google-fonts): Inter and JetBrains Mono. */
export const FONT_FAMILIES = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  mono: 'JetBrainsMono_500Medium',
  monoSemibold: 'JetBrainsMono_600SemiBold',
} as const;

const WEIGHTS: Record<Weight, TextStyle['fontWeight']> = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
};

/**
 * One text style per weight. With the fonts loaded each weight is its own family (Android ignores
 * `fontWeight` on a custom font); without them (still loading, or a unit test) the system font with
 * the weight.
 */
function fontStyles(loaded: boolean) {
  const f = (w: Weight): TextStyle =>
    loaded ? { fontFamily: FONT_FAMILIES[w] } : { fontWeight: WEIGHTS[w] };
  return {
    regular: f('regular'),
    medium: f('medium'),
    semibold: f('semibold'),
    bold: f('bold'),
    mono: (loaded
      ? { fontFamily: FONT_FAMILIES.mono }
      : { fontFamily: 'monospace', fontWeight: '500' }) as TextStyle,
    monoSemibold: (loaded
      ? { fontFamily: FONT_FAMILIES.monoSemibold }
      : { fontFamily: 'monospace', fontWeight: '600' }) as TextStyle,
  };
}

export function themeFor(
  scheme: SchemeName,
  fontsLoaded = false,
  accent: AccentName = DEFAULT_ACCENT,
) {
  const preset = tokens.mobile.accents[accent][scheme];
  const c = { ...tokens.mobile.color[scheme], brand: preset.brand, accent: preset.accent };
  const tone = (k: 'success' | 'violet' | 'info' | 'warning' | 'danger' | 'neutral') => ({
    solid: c[k].solid,
    on: c[k].on,
    subtle: c[k].subtle,
    text: c[k].text,
  });
  return {
    scheme,
    accent,
    colors: {
      bg: c.bg,
      surface: c.surface,
      raised: c.raised,
      sunken: c.sunken,
      text: c.text,
      muted: c.muted,
      /** Card outlines and dividers (decorative). */
      border: c.hairline,
      /** Input and secondary-button outlines (3:1). */
      borderStrong: c['border-strong'],
      focus: c.focus,
      scrim: c.scrim,
      /** The mint accent (active tab, switches, links, selection); the primary button is the gradient. */
      primary: {
        solid: c.accent.solid,
        on: c.accent.on,
        subtle: c.accent.subtle,
        text: c.accent.text,
      },
      brand: {
        start: c.brand.start,
        mid: c.brand.mid,
        end: c.brand.end,
        on: c.brand.on,
        onMuted: c.brand['on-muted'],
        glow: c.brand.glow,
      },
      success: tone('success'),
      violet: tone('violet'),
      info: tone('info'),
      warning: tone('warning'),
      danger: tone('danger'),
      neutral: tone('neutral'),
    },
    /** Gradients for expo-linear-gradient: buttons left to right, cards on the diagonal. */
    gradient: {
      brand: [c.brand.start, c.brand.end] as const,
      hero: [c.brand.start, c.brand.mid, c.brand.end] as const,
    },
    space: tokens.space,
    radius: {
      ...tokens.radius,
      button: tokens.mobile.radius.button,
      card: tokens.mobile.radius.card,
      hero: tokens.mobile.radius.hero,
      sheet: tokens.mobile.radius.sheet,
      tile: tokens.mobile.radius.tile,
    },
    size: {
      touch: tokens.size['control-touch'],
      touchLarge: tokens.mobile.size.button,
      input: tokens.mobile.size.input,
      icon: tokens.size['icon-lg'],
      tabBar: tokens.mobile.size['tab-bar'],
      fab: tokens.mobile.size.fab,
    },
    text: {
      caption: { fontSize: 13, lineHeight: 18 },
      body: { fontSize: tokens.font.size.md, lineHeight: tokens.font.lineHeight.md },
      title: { fontSize: tokens.font.size.xl, lineHeight: tokens.font.lineHeight.xl },
      heading: { fontSize: tokens.font.size['2xl'], lineHeight: tokens.font.lineHeight['2xl'] },
      display: { fontSize: 30, lineHeight: 36 },
    },
    /** `fontWeight` values, for the few places that need the number (prefer `font`). */
    weight: {
      regular: '400' as const,
      medium: '500' as const,
      semibold: '600' as const,
      bold: '700' as const,
    },
    /** Spread into a text style: `{ ...t.font.semibold }` (Inter, or the system font until it loads). */
    font: fontStyles(fontsLoaded),
    fontsLoaded,
  };
}

export type Theme = ReturnType<typeof themeFor>;
export type Tone = 'info' | 'success' | 'warning' | 'danger';

const fallback = {
  light: themeFor('light'),
  dark: themeFor('dark'),
};

/** The scheme a preference resolves to on a phone whose appearance is `system`. */
export function resolveScheme(
  preference: ThemePreference,
  system: string | null | undefined,
): SchemeName {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

export interface ThemeValue {
  theme: Theme;
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
  accent: AccentName;
  setAccent: (a: AccentName) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);

/**
 * Supplies the theme of the person's choice. `preference` and `setPreference` come from the caller
 * (`useThemePreferenceState` keeps it on the phone), so a test can drive it directly.
 */
export function ThemeProvider({
  preference,
  setPreference,
  accent = DEFAULT_ACCENT,
  setAccent = () => undefined,
  fontsLoaded = false,
  children,
}: {
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
  accent?: AccentName;
  setAccent?: (a: AccentName) => void;
  fontsLoaded?: boolean;
  children: ReactNode;
}) {
  const system = useColorScheme();
  const scheme = resolveScheme(preference, system);
  const theme = useMemo(() => themeFor(scheme, fontsLoaded, accent), [scheme, fontsLoaded, accent]);
  const value = useMemo(
    () => ({ theme, preference, setPreference, accent, setAccent }),
    [theme, preference, setPreference, accent, setAccent],
  );
  return createElement(ThemeContext.Provider, { value }, children);
}

/** The live theme: the person's choice, or the phone's appearance outside a provider. */
export function useTheme(): Theme {
  const ctx = useContext(ThemeContext);
  const system = useColorScheme();
  if (ctx) return ctx.theme;
  return system === 'dark' ? fallback.dark : fallback.light;
}

/** The System / Light / Dark and accent choices with their setters (Me); `null` outside a provider. */
export function useThemePreference(): Omit<ThemeValue, 'theme'> | null {
  const ctx = useContext(ThemeContext);
  return ctx
    ? {
        preference: ctx.preference,
        setPreference: ctx.setPreference,
        accent: ctx.accent,
        setAccent: ctx.setAccent,
      }
    : null;
}
