import { Pressable, Text as RNText, StyleSheet, View } from 'react-native';
import { useTheme } from './theme';

/**
 * Choice controls of the custody sheets (design system M11: segmented control, chips): every option
 * at least 44 pt tall, labelled for VoiceOver and TalkBack, its selection said by the state and not
 * only by colour (a check mark and the bold label).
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
    <View style={{ gap: t.space[1] }}>
      <RNText style={[t.text.caption, { color: t.colors.text, fontWeight: t.weight.medium }]}>
        {label}
      </RNText>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        testID={testID}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}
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
                  minHeight: t.size.touch,
                  paddingHorizontal: t.space[3],
                  borderRadius: t.radius.lg,
                  backgroundColor: selected ? t.colors.primary.subtle : t.colors.surface,
                  borderColor: selected ? t.colors.primary.solid : t.colors.borderStrong,
                  borderWidth: selected ? 2 : StyleSheet.hairlineWidth * 2,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <RNText
                style={[
                  t.text.body,
                  {
                    color: selected ? t.colors.primary.text : t.colors.text,
                    fontWeight: selected ? t.weight.semibold : t.weight.regular,
                  },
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

/** A small secondary button (quick dates, "Change"), still 44 pt tall. */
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
          paddingHorizontal: t.space[3],
          borderRadius: t.radius.lg,
          borderColor: selected ? t.colors.primary.solid : t.colors.borderStrong,
          borderWidth: StyleSheet.hairlineWidth * 2,
          backgroundColor: selected ? t.colors.primary.subtle : t.colors.surface,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <RNText style={[t.text.body, { color: t.colors.primary.text, fontWeight: t.weight.medium }]}>
        {label}
      </RNText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  option: { alignItems: 'center', justifyContent: 'center' },
});
