import type { TypedClient } from '@assettracker/api-client';
import { extractScanCode } from '@assettracker/schemas';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  Text as RNText,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { handOff } from '@/lib/asset-card';
import { classifyScannedCode, LABEL_NOT_CREATABLE } from '@/lib/quick-create';
import { BARCODE_TYPES, problemText, resolveCode, ScanGate, type ScanOutcome } from '@/lib/scan';
import { clock, scanTimings, type ScanTimings, type TimingOutcome } from '@/lib/scan-timings';
import { Banner, Button, Card, Screen, Text, TextField } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Haptic feedback of a scan result (design system section 7: haptic feedback on scan result). */
export interface ScanFeedback {
  found(): void;
  missed(): void;
}

const haptics: ScanFeedback = {
  found: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  missed: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
};

type Last =
  | { kind: 'asset'; code: string; tag: string; title: string }
  | { kind: 'problem'; code: string; title: string };

type Source = 'camera' | 'manual';

/**
 * MOB-02, the Scan tab (M3-SCAN-01): the camera full screen with a reticle, the torch, the last result,
 * a continuous mode, and typing the tag by hand. A read resolves the code (M3-SCAN-02) and opens the
 * asset card; an unknown, foreign or out-of-scope code reads "No asset with that label". Lookup is the
 * only mode in 0.3.2 (check-out, check-in and stocktake modes come with their flows). Runs in Expo Go
 * (expo-camera, expo-haptics).
 */
export function ScanScreen({
  api,
  active,
  onOpenAsset,
  subtitle = 'Look up an asset',
  now = clock,
  timings = scanTimings,
  feedback = haptics,
  onCreate,
}: {
  api: TypedClient | null;
  /** The tab is on screen: the camera runs only then. */
  active: boolean;
  /** Opens the asset card for a label code (the scan was handed over with `handOff`). */
  onOpenAsset: (code: string) => void;
  /** What a scan does now ("Look up an asset", or "Scan the asset to check out" from Home). */
  subtitle?: string;
  now?: () => number;
  timings?: ScanTimings;
  feedback?: ScanFeedback;
  /** Roles with `asset:create`: an unknown code offers **Create asset** (M3-FLOW-06). */
  onCreate?: (raw: string) => void;
}) {
  const t = useTheme();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [manual, setManual] = useState(false);
  const [typed, setTyped] = useState('');
  const [torch, setTorch] = useState(false);
  const [continuous, setContinuous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<ScanOutcome, { kind: 'asset' }> | null>(null);
  const [last, setLast] = useState<Last | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const gate = useRef(new ScanGate());
  const mounted = useRef(true);
  /** What was read or typed, as is (a label URL stays a URL): quick-create needs to tell them apart. */
  const lastRaw = useRef('');
  const pendingTiming = useRef<{
    startedAt: number;
    outcome: TimingOutcome;
    source: Source;
  } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Back on the scanner (from the card, another tab): ready for the next label at once; the label
  // just looked up, probably still in view, waits one repeat window.
  useEffect(() => {
    if (active) {
      gate.current.resume(now());
      setBusy(false);
    } else {
      setTorch(false);
    }
  }, [active, now]);

  // Coming back from the phone's settings: read the camera permission again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission?.();
    });
    return () => sub.remove();
  }, [getPermission]);

  // The scan-to-result time ends when the result is on screen (after this render was committed).
  useEffect(() => {
    const pending = pendingTiming.current;
    if (!pending) return;
    pendingTiming.current = null;
    timings.record({
      ms: now() - pending.startedAt,
      outcome: pending.outcome,
      source: pending.source,
    });
  }, [last, problem, now, timings]);

  const lookUp = useCallback(
    async (raw: string, source: Source) => {
      const startedAt = now();
      const code = extractScanCode(raw);
      if (!gate.current.accept(code, startedAt, source === 'manual')) return;
      if (!api) {
        // signed in but the server could not be reached at start-up
        setProblem({ kind: 'offline', code });
        return;
      }
      setBusy(true);
      setProblem(null);
      lastRaw.current = raw.trim();
      const outcome = await resolveCode(api, raw);
      if (!mounted.current) return;
      const stayHere = continuous && source === 'camera';

      if (outcome.kind === 'asset') {
        feedback.found();
        const asset = outcome.result.asset;
        const labelCode = asset.label_code ?? asset.asset_tag;
        if (stayHere) {
          pendingTiming.current = { startedAt, outcome: 'chip', source };
          setLast({
            kind: 'asset',
            code: labelCode,
            tag: asset.asset_tag,
            title: asset.name ?? asset.asset_tag,
          });
          setBusy(false);
          gate.current.release(now());
          return;
        }
        setLast({
          kind: 'asset',
          code: labelCode,
          tag: asset.asset_tag,
          title: asset.name ?? asset.asset_tag,
        });
        setBusy(false);
        if (source === 'manual') setTyped('');
        // The card records the time once it is on screen; the gate opens again when the scanner is
        // back in front (`active`).
        handOff(labelCode, outcome.result, startedAt, source);
        onOpenAsset(labelCode);
        return;
      }

      feedback.missed();
      pendingTiming.current = {
        startedAt,
        outcome:
          outcome.kind === 'not-found'
            ? 'not-found'
            : outcome.kind === 'other'
              ? 'other'
              : 'problem',
        source,
      };
      setLast({ kind: 'problem', code: outcome.code, title: problemText(outcome).title });
      setBusy(false);
      if (stayHere && outcome.kind === 'not-found') {
        // continuous: the chip says it, scanning goes on
        gate.current.release(now());
        return;
      }
      // The answer stays until "Try again" (reads of the same label would only repeat it).
      setProblem(outcome);
    },
    [api, continuous, feedback, now, onOpenAsset],
  );

  const tryAgain = () => {
    setProblem(null);
    gate.current.release(now());
  };

  const openManual = () => {
    setProblem(null);
    setManual(true);
    gate.current.release(now());
  };

  const openLast = () => {
    if (last?.kind === 'asset') void lookUp(last.code, 'manual');
  };

  // ------------------------------------------------------------------ typing the tag by hand
  if (manual) {
    return (
      <Screen testID="scan-manual">
        <Text variant="heading">Enter a tag</Text>
        <Text muted>
          Type the asset tag (the text under the barcode) or the code under the QR code.
        </Text>
        <TextField
          label="Asset tag or label code"
          value={typed}
          onChangeText={setTyped}
          autoFocus
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => {
            if (typed.trim()) void lookUp(typed, 'manual');
          }}
          testID="manual-code"
        />
        <Button
          label="Look up"
          loading={busy}
          disabled={!typed.trim()}
          onPress={() => void lookUp(typed, 'manual')}
          testID="manual-submit"
        />
        {problem ? (
          <ProblemCard
            outcome={problem}
            onTryAgain={tryAgain}
            raw={lastRaw.current}
            {...(onCreate ? { onCreate } : {})}
          />
        ) : null}
        {permission?.granted ? (
          <Button
            label="Back to the camera"
            variant="ghost"
            onPress={() => {
              setManual(false);
              setProblem(null);
              gate.current.resume(now());
            }}
            testID="manual-back"
          />
        ) : null}
      </Screen>
    );
  }

  // ------------------------------------------------------------------ camera permission
  if (!permission) {
    return (
      <Screen testID="scan-starting">
        <Text variant="heading">Scan</Text>
        <ActivityIndicator
          accessibilityLabel="Starting the camera"
          color={t.colors.primary.solid}
        />
      </Screen>
    );
  }

  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <Screen testID="scan-permission">
        <Text variant="heading">Scan</Text>
        <Text variant="title">Camera access</Text>
        <Text muted>
          The camera reads asset labels: QR codes and barcodes. Nothing is recorded or uploaded.
        </Text>
        {blocked ? (
          <>
            <Banner tone="warning" testID="camera-blocked">
              Camera access is turned off for this app, or restricted on this phone. Turn it on in
              the phone&apos;s settings, or enter the tag by hand.
            </Banner>
            <Button
              label="Open settings"
              onPress={() => void Linking.openSettings()}
              testID="open-settings"
            />
          </>
        ) : (
          <>
            {permission.status === 'denied' ? (
              <Banner tone="warning">Camera access was not allowed.</Banner>
            ) : null}
            <Button
              label="Allow camera"
              onPress={() => void requestPermission()}
              testID="allow-camera"
            />
          </>
        )}
        <Button
          label="Enter tag manually"
          variant="secondary"
          onPress={openManual}
          testID="enter-manually"
        />
      </Screen>
    );
  }

  // ------------------------------------------------------------------ the camera
  const overlayText = { color: '#FFFFFF' };
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} testID="scan-screen">
      {active && !cameraError ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
          onBarcodeScanned={problem || busy ? undefined : ({ data }) => void lookUp(data, 'camera')}
          onMountError={(e) => setCameraError(e.message || 'The camera could not start.')}
          accessibilityLabel="Camera viewfinder"
        />
      ) : null}

      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={[styles.topBar, { paddingHorizontal: t.space[4] }]}>
          <View>
            <RNText
              accessibilityRole="header"
              style={[t.text.title, overlayText, { fontWeight: t.weight.semibold }]}
            >
              Scan
            </RNText>
            <RNText style={[t.text.caption, overlayText]} testID="scan-subtitle">
              {subtitle}
            </RNText>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Torch"
            accessibilityHint="Turns the phone's light on or off"
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch((on) => !on)}
            testID="torch"
            style={[
              styles.roundButton,
              {
                minHeight: t.size.touch,
                minWidth: t.size.touch,
                backgroundColor: torch ? '#FFFFFF' : 'rgba(0,0,0,0.55)',
              },
            ]}
          >
            <RNText style={[t.text.caption, { color: torch ? '#000' : '#FFF', fontWeight: '600' }]}>
              {torch ? 'Light on' : 'Light'}
            </RNText>
          </Pressable>
        </View>

        <View style={styles.center} pointerEvents="none">
          <View
            style={styles.reticle}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          />
          <RNText style={[t.text.body, overlayText, styles.hint]}>
            {busy ? 'Looking up…' : 'Point at a QR code or barcode'}
          </RNText>
        </View>

        <View style={{ padding: t.space[4], gap: t.space[3] }}>
          {cameraError ? (
            <Banner tone="danger" title="The camera could not start">
              {`${cameraError} Enter the tag by hand instead.`}
            </Banner>
          ) : null}
          {problem ? (
            <ProblemCard
              outcome={problem}
              onTryAgain={tryAgain}
              onManual={openManual}
              raw={lastRaw.current}
              {...(onCreate ? { onCreate } : {})}
            />
          ) : null}
          {busy ? <ActivityIndicator accessibilityLabel="Looking up" color="#FFFFFF" /> : null}
          {last ? (
            <Pressable
              accessibilityRole={last.kind === 'asset' ? 'button' : 'text'}
              accessibilityLabel={`Last: ${last.kind === 'asset' ? `${last.tag}, ${last.title}` : `${last.code}, ${last.title}`}`}
              accessibilityHint={last.kind === 'asset' ? 'Opens the asset' : undefined}
              accessibilityLiveRegion="polite"
              disabled={last.kind !== 'asset' || busy}
              onPress={openLast}
              testID="last-chip"
              style={[
                styles.chip,
                {
                  minHeight: t.size.touch,
                  borderRadius: t.radius.lg,
                  paddingHorizontal: t.space[3],
                },
              ]}
            >
              <RNText style={[t.text.body, overlayText]}>
                <RNText style={{ fontWeight: '600' }}>{'Last: '}</RNText>
                {last.kind === 'asset'
                  ? `${last.tag}  ${last.title}`
                  : `${last.code}  ${last.title}`}
              </RNText>
            </Pressable>
          ) : null}
          <View
            style={[
              styles.chip,
              {
                minHeight: t.size.touch,
                borderRadius: t.radius.lg,
                paddingHorizontal: t.space[3],
                flexDirection: 'row',
                justifyContent: 'space-between',
              },
            ]}
          >
            <RNText style={[t.text.body, overlayText, { flex: 1 }]}>
              Continuous scan (stay on the camera)
            </RNText>
            <Switch
              accessibilityLabel="Continuous scan"
              accessibilityHint="Keeps the camera open and shows each result in the Last line"
              value={continuous}
              onValueChange={setContinuous}
              testID="continuous"
            />
          </View>
          <Button
            label="Enter tag manually"
            variant="secondary"
            onPress={openManual}
            testID="enter-manually"
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

function ProblemCard({
  outcome,
  onTryAgain,
  onManual,
  raw,
  onCreate,
}: {
  outcome: Exclude<ScanOutcome, { kind: 'asset' }>;
  onTryAgain: () => void;
  onManual?: () => void;
  /** The read or typed text as is. */
  raw?: string;
  onCreate?: (raw: string) => void;
}) {
  const text = problemText(outcome);
  // Quick-create (M3-FLOW-06, ED-50): only for an unknown code, only for roles that create assets,
  // never for an Asset Tracker label (its code is the server's; decided from the text alone).
  const scanned = onCreate && outcome.kind === 'not-found' && raw ? classifyScannedCode(raw) : null;
  return (
    <Card>
      <Banner
        tone={outcome.kind === 'other' ? 'info' : 'warning'}
        title={text.title}
        testID="scan-problem"
      >
        {text.body}
      </Banner>
      {scanned?.kind === 'label' ? (
        <Text muted testID="scan-label-not-creatable">
          {`${LABEL_NOT_CREATABLE.title}. ${LABEL_NOT_CREATABLE.body}`}
        </Text>
      ) : null}
      {scanned?.kind === 'code' && raw ? (
        <Button
          label="Create asset"
          onPress={() => onCreate?.(raw)}
          accessibilityHint="Creates a new asset with this code"
          testID="create-asset"
        />
      ) : null}
      <Button
        label="Try again"
        variant={scanned?.kind === 'code' ? 'secondary' : 'primary'}
        onPress={onTryAgain}
        testID="try-again"
      />
      {onManual ? (
        <Button
          label="Enter manually"
          variant="secondary"
          onPress={onManual}
          testID="problem-manual"
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  roundButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  reticle: {
    width: '72%',
    aspectRatio: 1.4,
    maxWidth: 320,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    borderRadius: 16,
  },
  hint: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    overflow: 'hidden',
    textAlign: 'center',
  },
  chip: {
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
});
