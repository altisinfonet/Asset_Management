import Feather from '@expo/vector-icons/Feather';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { iconMirror } from '@/i18n/direction';
import { type Theme, type Tone, useTheme } from './theme';

/**
 * The React Native component kit (M3-MOB-01, restyled in 0.3.6 to the dark redesign, ED-55): screen,
 * text, button (the brand gradient for primary actions), text field, card, highlight card, banner,
 * list item, badge, icon, icon tile, avatar. Every control has an accessibility role and label,
 * respects the phone's font scaling (minimum heights only, never a fixed height), and is at least
 * 44 pt tall (primary actions 52 pt).
 */

export type IconName = ComponentProps<typeof Feather>['name'];

/**
 * A line icon (Feather, in Expo Go). Decorative: the control around it carries the label. An icon that points
 * along the reading direction (a chevron, an arrow, sign in/out) is mirrored in a right-to-left layout
 * (`iconMirror` of `@/i18n/direction`); checks, clocks, the camera and the scan shapes are not.
 */
export function Icon({
  name,
  size = 20,
  color,
  style,
}: {
  name: IconName;
  size?: number;
  color?: string;
  style?: TextStyle;
}) {
  const t = useTheme();
  return (
    <Feather
      name={name}
      size={size}
      color={color ?? t.colors.text}
      style={[iconMirror(name), style]}
      // Icons grow with the phone's text size like the labels next to them.
      allowFontScaling
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    />
  );
}

/** `#RRGGBB` plus an alpha byte (`alpha(c, 0.3)`): tints and outlines from a token. */
export function alpha(hex: string, a: number): string {
  const byte = Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `${hex.slice(0, 7)}${byte}`;
}

// ------------------------------------------------------------------------------------ Screen

export function Screen({
  children,
  scroll = true,
  refreshing,
  onRefresh,
  testID,
}: {
  children: ReactNode;
  scroll?: boolean;
  /** Pull to refresh (scrolling screens only). */
  refreshing?: boolean;
  onRefresh?: () => void;
  testID?: string;
}) {
  const t = useTheme();
  const content = (
    <View
      style={{
        paddingHorizontal: t.space[5],
        paddingTop: t.space[3],
        paddingBottom: t.space[8],
        gap: t.space[4],
        flexGrow: 1,
      }}
    >
      {children}
    </View>
  );
  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: t.colors.bg }}
      testID={testID}
    >
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={!!refreshing}
                onRefresh={onRefresh}
                tintColor={t.colors.primary.solid}
                colors={[t.colors.primary.solid]}
                progressBackgroundColor={t.colors.surface}
              />
            ) : undefined
          }
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

// -------------------------------------------------------------------------------------- Text

type Variant = 'display' | 'heading' | 'title' | 'body' | 'caption';

export function Text({
  children,
  variant = 'body',
  muted,
  mono,
  style,
  role,
  testID,
}: {
  children: ReactNode;
  variant?: Variant;
  muted?: boolean;
  mono?: boolean;
  style?: TextStyle;
  role?: 'header' | 'text';
  testID?: string;
}) {
  const t = useTheme();
  const heading = variant === 'display' || variant === 'heading' || variant === 'title';
  return (
    <RNText
      accessibilityRole={role ?? (heading ? 'header' : 'text')}
      testID={testID}
      style={[
        t.text[variant],
        { color: muted ? t.colors.muted : t.colors.text },
        variant === 'display' || variant === 'heading'
          ? t.font.bold
          : variant === 'title'
            ? t.font.semibold
            : t.font.regular,
        mono ? (heading ? t.font.monoSemibold : t.font.mono) : null,
        style,
      ]}
    >
      {children}
    </RNText>
  );
}

// ------------------------------------------------------------------------------------ Button

function buttonPalette(t: Theme, variant: 'primary' | 'secondary' | 'danger' | 'ghost') {
  return {
    // The primary button is the brand gradient; its own background is the first stop underneath.
    primary: { bg: t.colors.brand.start, fg: t.colors.brand.on, border: 'transparent' },
    secondary: { bg: 'transparent', fg: t.colors.text, border: t.colors.borderStrong },
    danger: { bg: t.colors.danger.solid, fg: t.colors.danger.on, border: t.colors.danger.solid },
    ghost: { bg: 'transparent', fg: t.colors.primary.text, border: 'transparent' },
  }[variant];
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'large',
  icon,
  loading,
  disabled,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'large' | 'regular';
  /** A line icon before the label. */
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  const inactive = disabled || loading;
  const palette = buttonPalette(t, variant);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        {
          minHeight: size === 'large' ? t.size.touchLarge : t.size.touch,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: variant === 'secondary' ? 1.5 : 0,
          borderRadius: t.radius.button,
          paddingHorizontal: variant === 'ghost' ? t.space[3] : t.space[5],
          gap: t.space[2],
          opacity: inactive ? 0.55 : pressed ? 0.85 : 1,
        },
        variant === 'primary' ? brandShadow(t) : null,
      ]}
    >
      {variant === 'primary' ? (
        <LinearGradient
          colors={t.gradient.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[StyleSheet.absoluteFill, { borderRadius: t.radius.button }]}
          pointerEvents="none"
        />
      ) : null}
      {loading ? <ActivityIndicator color={palette.fg} /> : null}
      {icon && !loading ? <Icon name={icon} size={20} color={palette.fg} /> : null}
      <RNText style={[t.text.body, t.font.semibold, { color: palette.fg, textAlign: 'center' }]}>
        {label}
      </RNText>
    </Pressable>
  );
}

/** The soft pink glow under gradient controls (iOS shadow; Android elevation). */
export function brandShadow(t: Theme): ViewStyle {
  return {
    shadowColor: t.colors.brand.end,
    shadowOpacity: t.scheme === 'dark' ? 0.55 : 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  };
}

// --------------------------------------------------------------------------------- TextField

export function TextField({
  label,
  hint,
  error,
  testID,
  ...input
}: TextInputProps & { label: string; hint?: string; error?: string | null; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>{label}</RNText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={t.colors.muted}
        selectionColor={t.colors.focus}
        keyboardAppearance={t.scheme}
        testID={testID}
        {...input}
        style={[
          t.text.body,
          t.font.medium,
          {
            minHeight: t.size.input,
            color: t.colors.text,
            backgroundColor: t.colors.sunken,
            borderColor: error ? t.colors.danger.text : t.colors.borderStrong,
            borderWidth: 1.5,
            borderRadius: t.radius.button,
            paddingHorizontal: t.space[4],
            paddingVertical: t.space[3],
          },
          input.style as TextStyle,
        ]}
      />
      {hint && !error ? (
        <RNText style={[t.text.caption, t.font.regular, { color: t.colors.muted }]}>{hint}</RNText>
      ) : null}
      {error ? (
        <RNText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[t.text.caption, t.font.medium, { color: t.colors.danger.text }]}
        >
          {error}
        </RNText>
      ) : null}
    </View>
  );
}

// -------------------------------------------------------------------------------------- Card

export function Card({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: ViewStyle;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: t.colors.surface,
          borderColor: t.colors.border,
          borderWidth: 1,
          borderRadius: t.radius.card,
          padding: t.space[4],
          gap: t.space[2],
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** The highlight card: the brand gradient on the diagonal, white text (custody, the Home totals). */
export function HeroCard({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: ViewStyle;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          borderRadius: t.radius.hero,
          padding: t.space[4],
          paddingHorizontal: 18,
          gap: 2,
          backgroundColor: t.colors.brand.start,
          overflow: 'hidden',
        },
        brandShadow(t),
        style,
      ]}
    >
      <LinearGradient
        colors={t.gradient.hero}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.6 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* A decorative ring in the corner, as in the design. */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          end: -30,
          top: -40,
          width: 140,
          aspectRatio: 1,
          borderRadius: 70,
          borderWidth: 18,
          borderColor: alpha('#FFFFFF', 0.08),
        }}
      />
      {children}
    </View>
  );
}

// ------------------------------------------------------------------------------------ Banner

const BANNER_ICONS: Record<Tone, IconName> = {
  info: 'info',
  success: 'check-circle',
  warning: 'alert-triangle',
  danger: 'alert-circle',
};

export function Banner({
  tone,
  title,
  children,
  icon,
  testID,
}: {
  tone: Tone;
  title?: string;
  children?: ReactNode;
  icon?: IconName;
  testID?: string;
}) {
  const t = useTheme();
  const c = t.colors[tone];
  return (
    <View
      accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : 'summary'}
      accessibilityLiveRegion="polite"
      testID={testID}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: t.space[3],
        backgroundColor: c.subtle,
        borderColor: alpha(c.text, 0.35),
        borderWidth: 1,
        borderRadius: t.radius.tile,
        paddingVertical: t.space[3],
        paddingHorizontal: 14,
      }}
    >
      <Icon name={icon ?? BANNER_ICONS[tone]} size={18} color={c.text} style={{ marginTop: 3 }} />
      <View style={{ flex: 1, gap: t.space[1] }}>
        {title ? (
          <RNText style={[t.text.body, t.font.semibold, { color: c.text }]}>{title}</RNText>
        ) : null}
        {typeof children === 'string' ? (
          <RNText style={[t.text.body, t.font.regular, { color: c.text }]}>{children}</RNText>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------- ListItem

export function ListItem({
  title,
  subtitle,
  trailing,
  onPress,
  icon,
  iconColor,
  badge,
  mono,
  last,
  accessibilityHint,
  testID,
}: {
  title: string;
  subtitle?: string | null;
  trailing?: string | null;
  onPress?: () => void;
  /** A tile with a line icon before the text. */
  icon?: IconName;
  iconColor?: string;
  /** A status pill at the end (its label is read with the row). */
  badge?: { label: string; tone: BadgeTone } | null;
  /** The subtitle is a tag or code (JetBrains Mono). */
  mono?: boolean;
  /** The last row of its card: no divider under it. */
  last?: boolean;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
      {icon ? <IconTile name={icon} color={iconColor} size={40} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <RNText style={[t.text.body, t.font.semibold, { color: t.colors.text }]}>{title}</RNText>
        {subtitle ? (
          <RNText
            style={[t.text.caption, mono ? t.font.mono : t.font.regular, { color: t.colors.muted }]}
          >
            {subtitle}
          </RNText>
        ) : null}
      </View>
      {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
      {trailing ? (
        <RNText
          style={[
            t.text.caption,
            t.font.semibold,
            { color: onPress ? t.colors.primary.text : t.colors.muted },
          ]}
        >
          {trailing}
        </RNText>
      ) : null}
      {onPress ? <Icon name="chevron-right" size={18} color={t.colors.muted} /> : null}
    </View>
  );
  const style = {
    minHeight: t.size.touch,
    paddingVertical: t.space[3],
    justifyContent: 'center' as const,
    borderBottomColor: t.colors.border,
    borderBottomWidth: last ? 0 : 1,
  };
  const label = [title, subtitle, badge?.label].filter(Boolean).join(', ');
  if (!onPress) {
    return (
      <View style={style} testID={testID} accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]}
    >
      {body}
    </Pressable>
  );
}

// ------------------------------------------------------------------------------------- Badge

export type BadgeTone = Tone | 'primary' | 'neutral' | 'violet';

export function badgeColors(t: Theme, tone: BadgeTone) {
  if (tone === 'primary') return { subtle: t.colors.primary.subtle, text: t.colors.primary.text };
  return { subtle: t.colors[tone].subtle, text: t.colors[tone].text };
}

/** A pill (status, overdue). Colour is never the only signal: the label always says it. */
export function Badge({
  label,
  tone,
  testID,
}: {
  label: string;
  tone: BadgeTone;
  testID?: string;
}) {
  const t = useTheme();
  const c = badgeColors(t, tone);
  return (
    <View
      testID={testID}
      style={{
        alignSelf: 'flex-start',
        backgroundColor: c.subtle,
        borderRadius: t.radius.full,
        paddingHorizontal: 10,
        paddingVertical: 3,
      }}
    >
      <RNText style={[t.text.caption, t.font.semibold, { color: c.text, fontSize: 12 }]}>
        {label}
      </RNText>
    </View>
  );
}

// ------------------------------------------------------------------------------ Tiles, avatars

/** A rounded square with a line icon (lists, the Home actions); `gradient` for the main one. */
export function IconTile({
  name,
  color,
  size = 40,
  gradient,
}: {
  name: IconName;
  color?: string;
  size?: number;
  gradient?: boolean;
}) {
  const t = useTheme();
  return (
    <View
      style={{
        width: size,
        aspectRatio: 1,
        borderRadius: size >= 48 ? 16 : 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: gradient ? t.colors.brand.start : t.colors.raised,
        overflow: 'hidden',
      }}
    >
      {gradient ? (
        <LinearGradient
          colors={t.gradient.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
      <Icon
        name={name}
        size={Math.round(size * 0.5)}
        color={gradient ? t.colors.brand.on : (color ?? t.colors.text)}
      />
    </View>
  );
}

/** Initials of a name ("Joy Okafor" -> "JO"). */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

/** A round avatar with initials on the brand gradient (decorative: the name is next to it). */
export function Avatar({
  name,
  size = 46,
  ring,
  plain,
}: {
  name: string | null | undefined;
  size?: number;
  /** The pink ring of the Home and Me headers. */
  ring?: boolean;
  /** A quiet avatar (raised fill, violet initials) instead of the gradient. */
  plain?: boolean;
}) {
  const t = useTheme();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        aspectRatio: 1,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: plain ? t.colors.raised : t.colors.brand.start,
        overflow: 'hidden',
        borderWidth: ring ? 2 : 0,
        borderColor: alpha(t.colors.brand.glow, 0.6),
      }}
    >
      {plain ? null : (
        <LinearGradient
          colors={t.gradient.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}
      <RNText
        style={[
          t.font.bold,
          {
            color: plain ? t.colors.violet.text : t.colors.brand.on,
            fontSize: Math.round(size * 0.34),
          },
        ]}
      >
        {initials(name)}
      </RNText>
    </View>
  );
}

/** A small uppercase section label ("QUEUE · 2"). */
export function SectionLabel({ children }: { children: string }) {
  const t = useTheme();
  return (
    <RNText
      accessibilityRole="header"
      style={[
        t.text.caption,
        t.font.semibold,
        { color: t.colors.muted, textTransform: 'uppercase', letterSpacing: 1 },
      ]}
    >
      {children}
    </RNText>
  );
}

/** A back link at the top left ("‹ Home"), 44 pt tall. */
export function BackLink({
  label,
  onPress,
  accessibilityLabel,
  testID,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      testID={testID}
      hitSlop={8}
      style={({ pressed }) => ({
        minHeight: t.size.touch,
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 2,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name="chevron-left" size={20} color={t.colors.primary.text} />
      <RNText style={[t.text.body, t.font.semibold, { color: t.colors.primary.text }]}>
        {label}
      </RNText>
    </Pressable>
  );
}

// -------------------------------------------------------------------------------------- Ring

/**
 * A progress ring with its number in the middle (loaner pool gauges): `value` of `max`. Graphical: the
 * number and the label next to it say the same, so the ring itself is hidden from the screen reader.
 */
export function Ring({
  value,
  max,
  color,
  size = 64,
  testID,
}: {
  value: number;
  max: number;
  color: string;
  size?: number;
  testID?: string;
}) {
  const t = useTheme();
  const stroke = Math.round(size / 10);
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const c = size / 2;
  return (
    <View
      testID={testID}
      style={{ width: size, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={StyleSheet.absoluteFill}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={size} height={size}>
          <Circle cx={c} cy={c} r={r} fill="none" stroke={t.colors.border} strokeWidth={stroke} />
          {share > 0 ? (
            <Circle
              cx={c}
              cy={c}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${circumference} ${circumference}`}
              strokeDashoffset={circumference * (1 - share)}
              transform={`rotate(-90 ${c} ${c})`}
            />
          ) : null}
        </Svg>
      </View>
      <RNText style={[t.font.bold, { color: t.colors.text, fontSize: Math.round(size * 0.26) }]}>
        {String(value)}
      </RNText>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
