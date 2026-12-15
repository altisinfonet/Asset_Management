import { extractScanCode } from '@assettracker/schemas';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Linking, Text as RNText, StyleSheet, View } from 'react-native';
import { useI18n } from '@/i18n';
import { BARCODE_TYPES, ScanGate } from '@/lib/scan';
import { Chip } from './controls';
import { Button, Icon, Text, TextField } from './kit';
import { useTheme } from './theme';

/**
 * A step number (component sheet, 0.3.6 redesign): a done step is a mint circle with a check, the
 * current one the brand gradient with its number, a later one an outline. Decorative: the step's own
 * words say it (the check and the number are a second signal, never colour alone).
 */
export function StepNumber({
  n,
  state = 'current',
  size = 28,
}: {
  n: number;
  state?: 'done' | 'current' | 'next';
  size?: number;
}) {
  const t = useTheme();
  const i18n = useI18n();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        width: size,
        aspectRatio: 1,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        backgroundColor:
          state === 'done'
            ? t.colors.primary.solid
            : state === 'current'
              ? t.colors.brand.start
              : 'transparent',
        borderWidth: state === 'next' ? 2 : 0,
        borderColor: t.colors.borderStrong,
      }}
    >
      {state === 'current' ? (
        <LinearGradient
          colors={t.gradient.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
      {state === 'done' ? (
        <Icon name="check" size={Math.round(size * 0.57)} color={t.colors.primary.on} />
      ) : (
        <RNText
          style={[
            t.font.bold,
            { fontSize: 13, color: state === 'current' ? t.colors.brand.on : t.colors.muted },
          ]}
        >
          {i18n.formatNumber(n)}
        </RNText>
      )}
    </View>
  );
}

/**
 * The scanner strip of the continuous flows (wireframe MOB-06 "scanner strip"; the loaner quick
 * check-out and bulk check-in of MOB-07): a camera window inside the screen that keeps reading, one
 * code at a time (the next read waits until the last one is handled; the same label in view is ignored
 * for the 2 s repeat window), a torch, and typing the code by hand. Expo Go's expo-camera only.
 * Restyled in 0.3.6: the dark camera window with the mint scan line, and an optional step number.
 */
export function ScanStrip({
  label,
  hint,
  onCode,
  active = true,
  manualLabel,
  testID = 'strip',
  now = Date.now,
  step,
}: {
  label: string;
  hint?: string;
  /** Handles one code (label URLs are reduced to their code); the strip reads again when it resolves. */
  onCode: (code: string, source: 'camera' | 'manual') => Promise<void> | void;
  /** The camera runs only while true (the screen is in front). */
  active?: boolean;
  /** The label of the typed field; "Tag or code" when omitted. */
  manualLabel?: string;
  testID?: string;
  now?: () => number;
  /** The step this strip is (the loan desk): its number in a circle before the label, read "2. label". */
  step?: number;
}) {
  const t = useTheme();
  const i18n = useI18n();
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
    <View style={{ gap: t.space[3] }} testID={testID}>
      {step ? (
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={`${i18n.formatNumber(step)}. ${label}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
        >
          <StepNumber n={step} />
          <View style={{ flex: 1 }}>
            <Text variant="title" style={{ fontSize: 16, lineHeight: 22 }}>
              {label}
            </Text>
          </View>
        </View>
      ) : (
        <Text variant="title">{label}</Text>
      )}
      {hint ? (
        <Text muted variant="caption">
          {hint}
        </Text>
      ) : null}
      {granted ? (
        <View
          style={[
            styles.window,
            { borderRadius: t.radius.button, backgroundColor: '#000', minHeight: 180 },
          ]}
        >
          {active ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
              onBarcodeScanned={busy ? undefined : ({ data }) => void handle(data, 'camera')}
              accessibilityLabel={i18n.t('scan.camera.viewfinder')}
            />
          ) : null}
          <View pointerEvents="none" style={styles.center}>
            <View style={styles.reticle}>
              {/* The mint scan line across the frame, with its glow. */}
              <View
                style={[
                  styles.line,
                  { backgroundColor: t.colors.primary.solid, shadowColor: t.colors.primary.solid },
                ]}
              />
            </View>
            <RNText style={[t.text.caption, t.font.medium, styles.hint]}>
              {busy ? i18n.t('scan.strip.working') : i18n.t('scan.strip.next')}
            </RNText>
          </View>
        </View>
      ) : permission ? (
        <View style={{ gap: t.space[2] }}>
          <Text muted>{i18n.t('scan.strip.intro')}</Text>
          {permission.canAskAgain ? (
            <Button
              label={i18n.t('scan.permission.allow')}
              variant="secondary"
              icon="camera"
              onPress={() => void requestPermission()}
              testID={`${testID}-allow`}
            />
          ) : (
            <Button
              label={i18n.t('common.openSettings')}
              variant="secondary"
              icon="settings"
              onPress={() => void Linking.openSettings()}
              testID={`${testID}-settings`}
            />
          )}
        </View>
      ) : null}
      {granted ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          <Chip
            label={torch ? i18n.t('scan.camera.lightOn') : i18n.t('scan.camera.light')}
            selected={torch}
            onPress={() => setTorch((on) => !on)}
            accessibilityHint={i18n.t('scan.camera.torchHint')}
            testID={`${testID}-torch`}
          />
        </View>
      ) : null}
      <TextField
        label={manualLabel ?? i18n.t('scan.strip.manualLabel')}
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
        label={i18n.t('scan.strip.add')}
        variant="secondary"
        size="regular"
        icon="plus"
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
    width: '70%',
    height: 90,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: 12,
    justifyContent: 'center',
  },
  line: {
    marginHorizontal: 12,
    height: 2,
    borderRadius: 1,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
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
