import { Pressable, Text as RNText, StyleSheet, Switch, View } from 'react-native';
import { Icon } from './kit';
import { useTheme } from './theme';

/**
 * Choice controls of the sheets (design system M11, restyled in 0.3.6): the segmented control (a
 * track with the chosen option lifted out in the text colour), chips (pills, the chosen one mint) and
 * a switch. Every option at least 44 pt tall, labelled for VoiceOver and TalkBack, its selection said
 * by the state and not only by colour (a check mark and the bold label).
 */

export interface Option<T extends string> {
  value: T;
  label: string;
}

/** One choice of a few (Person / Location / Asset; a condition): a radio group. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  testID,
}: {
  label: string;
  options: Array<Option<T>>;
  value: T;
  onChange: (value: T) => void;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>{label}</RNText>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        testID={testID}
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: t.space[1],
          padding: t.space[1],
          borderRadius: t.radius.tile,
          backgroundColor: t.colors.sunken,
          borderWidth: 1,
          borderColor: t.colors.border,
        }}
      >
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityLabel={o.label}
              accessibilityState={{ checked: selected, selected }}
              onPress={() => onChange(o.value)}
              testID={testID ? `${testID}-${o.value}` : undefined}
              style={({ pressed }) => [
                styles.option,
                {
                  flexGrow: 1,
                  minHeight: t.size.touch,
                  paddingHorizontal: t.space[3],
                  borderRadius: 10,
                  backgroundColor: selected ? t.colors.text : 'transparent',
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <RNText
                style={[
                  t.text.body,
                  selected ? t.font.semibold : t.font.medium,
                  { color: selected ? t.colors.bg : t.colors.text, fontSize: 15 },
                ]}
              >
                {selected ? `✓ ${o.label}` : o.label}
              </RNText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A small secondary button (quick dates, "Change"), a pill still 44 pt tall. */
export function Chip({
  label,
  onPress,
  selected,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.option,
        {
          minHeight: t.size.touch,
          paddingHorizontal: t.space[4],
          borderRadius: t.radius.full,
          borderColor: selected ? t.colors.primary.solid : t.colors.borderStrong,
          borderWidth: 1.5,
          backgroundColor: selected ? t.colors.primary.subtle : 'transparent',
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <RNText
        style={[
          t.text.caption,
          t.font.semibold,
          { color: selected ? t.colors.primary.text : t.colors.text, fontSize: 14 },
        ]}
      >
        {label}
      </RNText>
    </Pressable>
  );
}

/** A tick box with its label (ED-109: "Ask to confirm", "I received it"); the whole row is the target. */
export function CheckboxRow({
  label,
  checked,
  onChange,
  testID,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        minHeight: t.size.touchLarge,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          width: 28,
          aspectRatio: 1,
          borderRadius: 8,
          borderWidth: 1.5,
          alignItems: 'center',
          justifyContent: 'center',
          borderColor: checked ? t.colors.primary.solid : t.colors.borderStrong,
          backgroundColor: checked ? t.colors.primary.solid : t.colors.sunken,
        }}
      >
        {checked ? <Icon name="check" size={18} color={t.colors.primary.on} /> : null}
      </View>
      <RNText style={[t.text.body, t.font.medium, { color: t.colors.text, flex: 1 }]}>
        {label}
      </RNText>
    </Pressable>
  );
}

/** A labelled on/off switch row (Continuous scan, Remember this phone), mint when on. */
export function ToggleRow({
  label,
  detail,
  value,
  onValueChange,
  testID,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        minHeight: t.size.touch,
      }}
    >
      <RNText style={[t.text.body, t.font.medium, { color: t.colors.text, flex: 1 }]}>
        {label}
        {detail ? (
          <RNText style={[t.font.regular, { color: t.colors.muted }]}>{` ${detail}`}</RNText>
        ) : null}
      </RNText>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: t.colors.borderStrong, true: t.colors.primary.solid }}
        thumbColor={value ? t.colors.primary.on : t.colors.surface}
        ios_backgroundColor={t.colors.borderStrong}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  option: { alignItems: 'center', justifyContent: 'center' },
});
