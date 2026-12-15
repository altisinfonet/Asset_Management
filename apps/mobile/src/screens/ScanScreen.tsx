import type { TypedClient } from '@assettracker/api-client';
import { extractScanCode } from '@assettracker/schemas';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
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
import { useI18n } from '@/i18n';
import { handOff } from '@/lib/asset-card';
import { classifyScannedCode, LABEL_NOT_CREATABLE } from '@/lib/quick-create';
import { BARCODE_TYPES, problemText, resolveCode, ScanGate, type ScanOutcome } from '@/lib/scan';
import { clock, scanTimings, type ScanTimings, type TimingOutcome } from '@/lib/scan-timings';
import {
  alpha,
  Banner,
  Button,
  Card,
  Icon,
  type IconName,
  IconTile,
  Screen,
  Text,
  TextField,
} from '@/ui/kit';
import { themeFor, useTheme } from '@/ui/theme';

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
  subtitle,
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
  /** What a scan does now ("Look up an asset" when omitted, or "Scan the asset to check out" from Home). */
  subtitle?: string;
  now?: () => number;
  timings?: ScanTimings;
  feedback?: ScanFeedback;
  /** Roles with `asset:create`: an unknown code offers **Create asset** (M3-FLOW-06). */
  onCreate?: (raw: string) => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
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

  // Back on the scanner (from the card, the create sheet, another tab): ready for the next label at
  // once; the label just looked up, probably still in view, waits one repeat window. An answer left
  // on screen ("No asset with that label") is old by then (the asset may have just been created), so
  // it goes and the camera reads again (B.51).
  const wasActive = useRef(active);
  useEffect(() => {
    if (active) {
      gate.current.resume(now());
      setBusy(false);
      if (!wasActive.current) setProblem(null);
    } else {
      setTorch(false);
    }
    wasActive.current = active;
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
        <Text variant="heading">{i18n.t('scan.manual.title')}</Text>
        <Text muted>{i18n.t('scan.manual.intro')}</Text>
        <TextField
          label={i18n.t('scan.manual.fieldLabel')}
          style={t.font.mono}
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
          label={i18n.t('scan.manual.lookUp')}
          loading={busy}
          disabled={!typed.trim()}
          icon="search"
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
            label={i18n.t('scan.manual.backToCamera')}
            variant="ghost"
            icon="camera"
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
        <Text variant="heading">{i18n.t('scan.title')}</Text>
        <ActivityIndicator
          accessibilityLabel={i18n.t('scan.starting')}
          color={t.colors.primary.solid}
        />
      </Screen>
    );
  }

  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <Screen testID="scan-permission">
        <Text variant="heading">{i18n.t('scan.title')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
          <IconTile name="camera" gradient size={48} />
          <Text variant="title" style={{ flex: 1 }}>
            {i18n.t('scan.permission.title')}
          </Text>
        </View>
        <Text muted>{i18n.t('scan.permission.intro')}</Text>
        {blocked ? (
          <>
            <Banner tone="warning" testID="camera-blocked">
              {i18n.t('scan.permission.blocked')}
            </Banner>
            <Button
              label={i18n.t('common.openSettings')}
              icon="settings"
              onPress={() => void Linking.openSettings()}
              testID="open-settings"
            />
          </>
        ) : (
          <>
            {permission.status === 'denied' ? (
              <Banner tone="warning">{i18n.t('scan.permission.denied')}</Banner>
            ) : null}
            <Button
              label={i18n.t('scan.permission.allow')}
              onPress={() => void requestPermission()}
              testID="allow-camera"
            />
          </>
        )}
        <Button
          label={i18n.t('scan.manual.enterTag')}
          variant="secondary"
          icon="type"
          onPress={openManual}
          testID="enter-manually"
        />
      </Screen>
    );
  }

  // ------------------------------------------------------------------ the camera
  // Black and white over the picture in both schemes (like the phone's camera app), with the dark
  // redesign's frame and cards.
  const overlayText = { color: CAMERA.text };
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} testID="scan-screen">
      {active && !cameraError ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: [...BARCODE_TYPES] }}
          onBarcodeScanned={problem || busy ? undefined : ({ data }) => void lookUp(data, 'camera')}
          onMountError={(e) => setCameraError(e.message || i18n.t('scan.camera.startFailed'))}
          accessibilityLabel={i18n.t('scan.camera.viewfinder')}
        />
      ) : null}

      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={[styles.topBar, { paddingHorizontal: t.space[5] }]}>
          <LinearGradient
            colors={['rgba(0,0,0,0.6)', 'rgba(0,0,0,0)']}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          <View style={{ flex: 1 }}>
            <RNText accessibilityRole="header" style={[t.text.title, t.font.bold, overlayText]}>
              {i18n.t('scan.title')}
            </RNText>
            <RNText
              style={[t.text.caption, t.font.regular, { color: CAMERA.neutral.text, fontSize: 14 }]}
              testID="scan-subtitle"
            >
              {subtitle ?? i18n.t('scan.subtitle.lookUp')}
            </RNText>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={i18n.t('scan.camera.torch')}
            accessibilityHint={i18n.t('scan.camera.torchHint')}
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch((on) => !on)}
            testID="torch"
            style={({ pressed }) => [
              styles.roundButton,
              {
                minHeight: 48,
                minWidth: 48,
                gap: t.space[1],
                backgroundColor: torch ? '#FFFFFF' : 'rgba(0,0,0,0.55)',
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Icon
              name={torch ? 'zap' : 'zap-off'}
              size={20}
              color={torch ? '#000000' : '#FFFFFF'}
            />
            <RNText style={[t.text.caption, t.font.semibold, { color: torch ? '#000' : '#FFF' }]}>
              {torch ? i18n.t('scan.camera.lightOn') : i18n.t('scan.camera.light')}
            </RNText>
          </Pressable>
        </View>

        <View style={styles.center} pointerEvents="none">
          <CameraFrame />
          <RNText style={[t.text.body, t.font.medium, overlayText, styles.hint]}>
            {busy ? i18n.t('scan.camera.lookingUp') : i18n.t('scan.camera.point')}
          </RNText>
        </View>

        <View style={{ padding: t.space[4], gap: t.space[3] }}>
          {cameraError ? (
            <Banner tone="danger" title={i18n.t('scan.camera.errorTitle')}>
              {i18n.t('scan.camera.errorBody', { error: cameraError })}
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
          {busy ? (
            <ActivityIndicator
              accessibilityLabel={i18n.t('scan.camera.lookingUpLabel')}
              color="#FFFFFF"
            />
          ) : null}
          {last ? (
            // The icons sit beside the pressable line (decorative, outside it), so the line reads
            // and is tested as its text alone.
            <View style={[styles.cameraCard, { borderRadius: t.radius.card }]}>
              <Pressable
                accessibilityRole={last.kind === 'asset' ? 'button' : 'text'}
                accessibilityLabel={i18n.t('scan.last.label', {
                  item: last.kind === 'asset' ? last.tag : last.code,
                  title: last.title,
                })}
                accessibilityHint={last.kind === 'asset' ? i18n.t('scan.last.hint') : undefined}
                accessibilityLiveRegion="polite"
                disabled={last.kind !== 'asset' || busy}
                onPress={openLast}
                testID="last-chip"
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: t.size.touch,
                  justifyContent: 'center',
                  paddingStart: 60,
                  paddingEnd: last.kind === 'asset' ? 40 : t.space[3],
                  paddingVertical: t.space[1],
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <RNText style={[t.text.body, t.font.regular, overlayText, { fontSize: 14 }]}>
                  <RNText
                    style={{ color: CAMERA.muted }}
                  >{`${i18n.t('scan.last.prefix')} `}</RNText>
                  <RNText style={t.font.monoSemibold}>
                    {last.kind === 'asset' ? last.tag : last.code}
                  </RNText>
                  {`  ${last.title}`}
                </RNText>
              </Pressable>
              <View pointerEvents="none" style={[styles.lastSide, { start: t.space[3] }]}>
                <View
                  style={[
                    styles.lastIcon,
                    {
                      backgroundColor:
                        last.kind === 'asset'
                          ? alpha(CAMERA.primary.solid, 0.18)
                          : alpha(CAMERA.warning.solid, 0.18),
                    },
                  ]}
                >
                  <Icon
                    name={last.kind === 'asset' ? 'check' : 'alert-triangle'}
                    size={20}
                    color={last.kind === 'asset' ? CAMERA.primary.solid : CAMERA.warning.text}
                  />
                </View>
              </View>
              {last.kind === 'asset' ? (
                <View pointerEvents="none" style={[styles.lastSide, { end: t.space[3] }]}>
                  <Icon name="chevron-right" size={18} color={CAMERA.muted} />
                </View>
              ) : null}
            </View>
          ) : null}
          <View
            style={[
              styles.cameraCard,
              {
                minHeight: t.size.touch,
                borderRadius: t.radius.card,
                paddingHorizontal: t.space[3],
                gap: t.space[3],
              },
            ]}
          >
            <RNText style={[t.text.body, t.font.medium, overlayText, { flex: 1, fontSize: 14 }]}>
              {`${i18n.t('scan.continuous.label')} `}
              <RNText style={[t.font.regular, { color: CAMERA.muted }]}>
                {i18n.t('scan.continuous.note')}
              </RNText>
            </RNText>
            <Switch
              accessibilityLabel={i18n.t('scan.continuous.label')}
              accessibilityHint={i18n.t('scan.continuous.hint')}
              value={continuous}
              onValueChange={setContinuous}
              trackColor={{ false: CAMERA.borderStrong, true: CAMERA.primary.solid }}
              thumbColor={continuous ? CAMERA.primary.on : CAMERA.neutral.text}
              ios_backgroundColor={CAMERA.borderStrong}
              testID="continuous"
            />
          </View>
          <CameraButton
            label={i18n.t('scan.manual.enterTag')}
            icon="type"
            onPress={openManual}
            testID="enter-manually"
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

/**
 * The colours drawn over the camera picture: the dark scheme's, in both schemes (the picture is dark
 * whatever the phone's appearance), from the same tokens.
 */
export const CAMERA = themeFor('dark').colors;

/** The scanning frame: violet top corners, pink bottom corners, a mint line across (decorative). */
export function CameraFrame() {
  return (
    <View style={styles.frame} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={[styles.corner, styles.cornerTL, { borderColor: CAMERA.violet.solid }]} />
      <View style={[styles.corner, styles.cornerTR, { borderColor: CAMERA.violet.solid }]} />
      <View style={[styles.corner, styles.cornerBL, { borderColor: CAMERA.brand.glow }]} />
      <View style={[styles.corner, styles.cornerBR, { borderColor: CAMERA.brand.glow }]} />
      <View
        style={[
          styles.scanLine,
          { backgroundColor: CAMERA.primary.solid, shadowColor: CAMERA.primary.solid },
        ]}
      />
    </View>
  );
}

/** A secondary button over the camera picture (dark fill, light text in both schemes), 52 pt. */
export function CameraButton({
  label,
  icon,
  onPress,
  accessibilityHint,
  testID,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  accessibilityHint?: string;
  testID?: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.cameraButton,
        {
          minHeight: t.size.touchLarge,
          borderRadius: t.radius.button,
          paddingHorizontal: t.space[5],
          gap: t.space[2],
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      {icon ? <Icon name={icon} size={20} color={CAMERA.text} /> : null}
      <RNText style={[t.text.body, t.font.semibold, { color: CAMERA.text, textAlign: 'center' }]}>
        {label}
      </RNText>
    </Pressable>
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
  const i18n = useI18n();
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
          {i18n.t('scan.problem.labelNotCreatable', {
            title: LABEL_NOT_CREATABLE.title,
            body: LABEL_NOT_CREATABLE.body,
          })}
        </Text>
      ) : null}
      {scanned?.kind === 'code' && raw ? (
        <Button
          label={i18n.t('scan.problem.createAsset')}
          onPress={() => onCreate?.(raw)}
          accessibilityHint={i18n.t('scan.problem.createAssetHint')}
          testID="create-asset"
        />
      ) : null}
      <Button
        label={i18n.t('common.retry')}
        variant={scanned?.kind === 'code' ? 'secondary' : 'primary'}
        onPress={onTryAgain}
        testID="try-again"
      />
      {onManual ? (
        <Button
          label={i18n.t('scan.manual.enterManually')}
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
    alignItems: 'flex-start',
    gap: 12,
    paddingTop: 12,
    paddingBottom: 24,
  },
  roundButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20 },
  frame: { width: '64%', maxWidth: 280, aspectRatio: 1, justifyContent: 'center' },
  corner: { position: 'absolute', width: 44, aspectRatio: 1 },
  // The four corners of the scan frame over the camera picture (which is never mirrored): physical on purpose, the
  // frame is symmetric and looks the same in both directions.
  // rtl-ignore: scan frame over the camera
  cornerTL: { top: 0, left: 0, borderTopWidth: 5, borderLeftWidth: 5, borderTopLeftRadius: 22 },
  // rtl-ignore: scan frame over the camera
  cornerTR: { top: 0, right: 0, borderTopWidth: 5, borderRightWidth: 5, borderTopRightRadius: 22 },
  // rtl-ignore: scan frame over the camera
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 5,
    borderLeftWidth: 5,
    borderBottomLeftRadius: 22,
  },
  // rtl-ignore: scan frame over the camera
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 5,
    borderRightWidth: 5,
    borderBottomRightRadius: 22,
  },
  scanLine: {
    marginHorizontal: 18,
    height: 3,
    borderRadius: 3,
    shadowOpacity: 0.8,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  hint: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
    textAlign: 'center',
  },
  cameraCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    backgroundColor: alpha(CAMERA.surface, 0.92),
    borderWidth: 1,
    borderColor: CAMERA.border,
  },
  lastSide: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  lastIcon: {
    width: 36,
    aspectRatio: 1,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: alpha(CAMERA.sunken, 0.92),
    borderWidth: 1.5,
    borderColor: CAMERA.borderStrong,
  },
});
