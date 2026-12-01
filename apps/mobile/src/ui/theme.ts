import { tokens } from '@assettracker/ui-tokens';
import { useColorScheme } from 'react-native';

/**
 * The app's theme, built from the web's design tokens (`packages/ui-tokens`, generated from
 * docs/design/tokens.json): the same colour roles, spacing and radii in light and dark, so the app and
 * the web read as one product (design system section 7). Mobile sizes follow the touch rules: body text
 * 16, controls at least 44 pt, primary actions 52 pt.
 */
export type SchemeName = 'light' | 'dark';

export function themeFor(scheme: SchemeName) {
  const c = tokens.color[scheme];
  return {
    scheme,
    colors: {
      bg: c.bg,
      surface: c.surface,
      sunken: c.sunken,
      text: c.text,
      muted: c.muted,
      border: c.border,
      borderStrong: c['border-strong'],
      focus: c.focus,
      primary: c.primary,
      success: c.success,
      warning: c.warning,
      danger: c.danger,
      info: c.info,
    },
    space: tokens.space,
    radius: tokens.radius,
    size: {
      touch: tokens.size['control-touch'],
      touchLarge: tokens.size['control-touch-lg'],
      icon: tokens.size['icon-lg'],
    },
    text: {
      // Mobile body is 16 (md); headings step up the same scale as the web.
      caption: { fontSize: tokens.font.size.sm, lineHeight: tokens.font.lineHeight.sm },
      body: { fontSize: tokens.font.size.md, lineHeight: tokens.font.lineHeight.md },
      title: { fontSize: tokens.font.size.xl, lineHeight: tokens.font.lineHeight.xl },
      heading: { fontSize: tokens.font.size['2xl'], lineHeight: tokens.font.lineHeight['2xl'] },
    },
    weight: {
      regular: '400' as const,
      medium: '500' as const,
      semibold: '600' as const,
    },
  };
}

export type Theme = ReturnType<typeof themeFor>;
export type Tone = 'info' | 'success' | 'warning' | 'danger';

const themes = { light: themeFor('light'), dark: themeFor('dark') };

/** The theme of the phone's appearance setting (light or dark), live. */
export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? themes.dark : themes.light;
}
