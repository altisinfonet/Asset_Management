import { extractScanCode } from '@assettracker/schemas';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Linking, Text as RNText, StyleSheet, View } from 'react-native';
import { BARCODE_TYPES, ScanGate } from '@/lib/scan';
import { Chip } from './controls';
import { Button, Text, TextField } from './kit';
import { useTheme } from './theme';

/**
 * The scanner strip of the continuous flows (wireframe MOB-06 "scanner strip"; the loaner quick
 * check-out and bulk check-in of MOB-07): a camera window inside the screen that keeps reading, one
 * code at a time (the next read waits until the last one is handled; the same label in view is ignored
 * for the 2 s repeat window), a torch, and typing the code by hand. Expo Go's expo-camera only.
 */
export function ScanStrip({
  label,
  hint,
  onCode,
  active = true,
  manualLabel = 'Tag or code',
  testID = 'strip',
  now = Date.now,
}: {
  label: string;
  hint?: string;
  /** Handles one code (label URLs are reduced to their code); the strip reads again when it resolves. */
  onCode: (code: string, source: 'camera' | 'manual') => Promise<void> | void;
  /** The camera runs only while true (the screen is in front). */
  active?: boolean;
  manualLabel?: string;
  testID?: string;
  now?: () => number;
}) {
  const t = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const gate = useRef(new ScanGate());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const handle = async (raw: string, source: 'camera' | 'manual') => {
    const code = extractScanCode(raw);
    if (!code) return;
    if (!gate.current.accept(code, now(), source === 'manual')) return;
    setBusy(true);
    try {
      await onCode(code, source);
      if (source === 'manual' && mounted.current) setTyped('');
    } finally {
      gate.current.release(now());
      if (mounted.current) setBusy(false);
    }
  };

  const granted = permission?.granted === true;
  return (
    <View style={{ gap: t.space[2] }} testID={testID}>
      <Text variant="title">{label}</Text>
      {hint ? <Text muted>{hint}</Text> : null}
      {granted ? (
        <View
          style={[
            styles.window,
            { borderRadius: t.radius.lg, backgroundColor: '#000', minHeight: 180 },
          ]}
        >
          {active ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
              onBarcodeScanned={busy ? undefined : ({ data }) => void handle(data, 'camera')}
              accessibilityLabel="Camera viewfinder"
            />
          ) : null}
          <View pointerEvents="none" style={styles.center}>
            <View style={styles.reticle} />
            <RNText style={[t.text.caption, styles.hint]}>
              {busy ? 'Working…' : 'Point at the next label'}
            </RNText>
          </View>
        </View>
      ) : permission ? (
        <View style={{ gap: t.space[2] }}>
          <Text muted>
            The camera reads the labels one after another. Allow it, or type each code below.
          </Text>
          {permission.canAskAgain ? (
            <Button
              label="Allow camera"
              variant="secondary"
              onPress={() => void requestPermission()}
              testID={`${testID}-allow`}
            />
          ) : (
            <Button
              label="Open settings"
              variant="secondary"
              onPress={() => void Linking.openSettings()}
              testID={`${testID}-settings`}
            />
          )}
        </View>
      ) : null}
      {granted ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          <Chip
            label={torch ? 'Light on' : 'Light'}
            selected={torch}
            onPress={() => setTorch((on) => !on)}
            accessibilityHint="Turns the phone's light on or off"
            testID={`${testID}-torch`}
          />
        </View>
      ) : null}
      <TextField
        label={manualLabel}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (typed.trim()) void handle(typed, 'manual');
        }}
        testID={`${testID}-code`}
      />
      <Button
        label="Add"
        variant="secondary"
        disabled={!typed.trim() || busy}
        loading={busy}
        onPress={() => void handle(typed, 'manual')}
        testID={`${testID}-add`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  window: { overflow: 'hidden', height: 200 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  reticle: {
    width: '60%',
    height: 90,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    borderRadius: 12,
  },
  hint: {
    color: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
  },
});
