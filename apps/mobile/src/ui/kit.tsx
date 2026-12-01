import type { ReactNode } from 'react';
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
import { type Tone, useTheme } from './theme';

/**
 * The small React Native component kit of M3-MOB-01 (design system section 7, M11): screen, text,
 * button, text field, card, banner, list item. Every control has an accessibility role and label,
 * respects the phone's font scaling, and is at least 44 pt tall (primary actions 52 pt).
 */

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
    <View style={{ padding: t.space[4], gap: t.space[4], flexGrow: 1 }}>{children}</View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.colors.bg }} testID={testID}>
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

type Variant = 'heading' | 'title' | 'body' | 'caption';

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
  return (
    <RNText
      accessibilityRole={role ?? (variant === 'heading' || variant === 'title' ? 'header' : 'text')}
      testID={testID}
      style={[
        t.text[variant],
        {
          color: muted ? t.colors.muted : t.colors.text,
          fontWeight:
            variant === 'heading' || variant === 'title' ? t.weight.semibold : t.weight.regular,
        },
        mono ? { fontFamily: 'monospace' } : null,
        style,
      ]}
    >
      {children}
    </RNText>
  );
}

// ------------------------------------------------------------------------------------ Button

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'large',
  loading,
  disabled,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'large' | 'regular';
  loading?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  const inactive = disabled || loading;
  const palette = {
    primary: {
      bg: t.colors.primary.solid,
      fg: t.colors.primary.on,
      border: t.colors.primary.solid,
    },
    secondary: { bg: t.colors.surface, fg: t.colors.text, border: t.colors.borderStrong },
    danger: { bg: t.colors.danger.solid, fg: t.colors.danger.on, border: t.colors.danger.solid },
    ghost: { bg: 'transparent', fg: t.colors.primary.text, border: 'transparent' },
  }[variant];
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
          borderRadius: t.radius.lg,
          paddingHorizontal: t.space[4],
          opacity: inactive ? 0.55 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} style={{ marginRight: t.space[2] }} />
      ) : null}
      <RNText style={[t.text.body, { color: palette.fg, fontWeight: t.weight.semibold }]}>
        {label}
      </RNText>
    </Pressable>
  );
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
    <View style={{ gap: t.space[1] }}>
      <RNText style={[t.text.caption, { color: t.colors.text, fontWeight: t.weight.medium }]}>
        {label}
      </RNText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={t.colors.muted}
        testID={testID}
        {...input}
        style={[
          t.text.body,
          {
            minHeight: t.size.touch,
            color: t.colors.text,
            backgroundColor: t.colors.surface,
            borderColor: error ? t.colors.danger.solid : t.colors.borderStrong,
            borderWidth: StyleSheet.hairlineWidth * 2,
            borderRadius: t.radius.md,
            paddingHorizontal: t.space[3],
            paddingVertical: t.space[2],
          },
          input.style as TextStyle,
        ]}
      />
      {hint && !error ? (
        <RNText style={[t.text.caption, { color: t.colors.muted }]}>{hint}</RNText>
      ) : null}
      {error ? (
        <RNText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[t.text.caption, { color: t.colors.danger.text }]}
        >
          {error}
        </RNText>
      ) : null}
    </View>
  );
}

// -------------------------------------------------------------------------------------- Card

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.colors.surface,
          borderColor: t.colors.border,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderRadius: t.radius.xl,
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

// ------------------------------------------------------------------------------------ Banner

export function Banner({
  tone,
  title,
  children,
  testID,
}: {
  tone: Tone;
  title?: string;
  children?: ReactNode;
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
        backgroundColor: c.subtle,
        borderColor: c.solid,
        borderLeftWidth: 4,
        borderRadius: t.radius.md,
        padding: t.space[3],
        gap: t.space[1],
      }}
    >
      {title ? (
        <RNText style={[t.text.body, { color: c.text, fontWeight: t.weight.semibold }]}>
          {title}
        </RNText>
      ) : null}
      {typeof children === 'string' ? (
        <RNText style={[t.text.body, { color: c.text }]}>{children}</RNText>
      ) : (
        children
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------------- ListItem

export function ListItem({
  title,
  subtitle,
  trailing,
  onPress,
  accessibilityHint,
  testID,
}: {
  title: string;
  subtitle?: string | null;
  trailing?: string | null;
  onPress?: () => void;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
      <View style={{ flex: 1, gap: 2 }}>
        <RNText style={[t.text.body, { color: t.colors.text, fontWeight: t.weight.medium }]}>
          {title}
        </RNText>
        {subtitle ? (
          <RNText style={[t.text.caption, { color: t.colors.muted }]}>{subtitle}</RNText>
        ) : null}
      </View>
      {trailing ? (
        <RNText style={[t.text.caption, { color: t.colors.muted }]}>{trailing}</RNText>
      ) : null}
    </View>
  );
  const style = {
    minHeight: t.size.touch,
    paddingVertical: t.space[2],
    justifyContent: 'center' as const,
    borderBottomColor: t.colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  };
  if (!onPress) {
    return (
      <View
        style={style}
        testID={testID}
        accessible
        accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
      >
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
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

export type BadgeTone = Tone | 'primary' | 'neutral';

/** A small pill (status, overdue). Colour is never the only signal: the label always says it. */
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
  const c =
    tone === 'neutral'
      ? { subtle: t.colors.sunken, text: t.colors.muted }
      : { subtle: t.colors[tone].subtle, text: t.colors[tone].text };
  return (
    <View
      testID={testID}
      style={{
        alignSelf: 'flex-start',
        backgroundColor: c.subtle,
        borderRadius: t.radius.sm,
        paddingHorizontal: t.space[2],
        paddingVertical: 2,
      }}
    >
      <RNText style={[t.text.caption, { color: c.text, fontWeight: t.weight.medium }]}>
        {label}
      </RNText>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
