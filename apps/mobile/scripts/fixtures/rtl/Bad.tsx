// A fixture for scripts/check-rtl.mjs (its test: src/i18n/check-rtl.test.ts). Not part of the app.
import { StyleSheet, Text, View } from 'react-native';

export function Bad({ wide }: { wide: boolean }) {
  return (
    <View style={{ marginLeft: 8, paddingRight: 4 }}>
      <View style={[{ position: 'absolute', left: 0 }, wide ? { right: 2 } : null]} />
      <Text style={{ textAlign: wide ? 'right' : 'center' }}>x</Text>
      {/* rtl-ignore: fixture, a deliberate physical side */}
      <View style={{ marginLeft: 1 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderLeftWidth: 2, borderTopRightRadius: 6, top: 0, right: 0 },
  // rtl-ignore: fixture, the whole entry is physical on purpose
  frame: { left: 0, borderLeftWidth: 5 },
  fine: { marginStart: 8, paddingEnd: 4, start: 0, textAlign: 'end' },
});

// data, not a style: not reported
export const groups = { left: [1], raised: null, right: [2] };
export const used = styles;
