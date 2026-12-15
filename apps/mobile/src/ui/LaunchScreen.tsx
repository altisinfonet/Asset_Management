import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Image,
  StyleSheet,
  Text as RNText,
  View,
} from 'react-native';
import { i18n } from '@/i18n';
import { APP_NAME } from '@/lib/config';
// The placeholder mark (F-15 replaces it): the same image as the native splash, so the hand-over from
// the native splash to this screen does not move or change it.
import MARK from '../../assets/splash-icon.png';
import { useTheme } from './theme';

/** The image size of the native splash (app.json expo-splash-screen `imageWidth`). */
export const LAUNCH_MARK_SIZE = 200;
/** The fade into the app; none with Reduce motion. */
export const LAUNCH_FADE_MS = 240;
/** The native splash is hidden at the latest after this long, even if the theme has not loaded. */
export const NATIVE_SPLASH_TIMEOUT_MS = 3000;

/** The phone's Reduce motion setting (iOS) / Remove animations (Android), kept up to date. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((on) => {
        if (!cancelled) setReduced(on);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
  return reduced;
}

/**
 * The in-app launch screen (0.3.6): the mark and the product name on the redesign's background, over
 * the app while the fonts, the theme and accent preference and the stored session load; then a short
 * fade into the first screen (none with Reduce motion), after which it is gone.
 *
 * The native splash (expo-splash-screen, store builds) shows the same mark on the same background; it
 * is held (`preventAutoHideAsync` in the root layout) until this screen has drawn with the person's
 * theme, so there is no white flash between the two. Expo Go shows its own loading screen first and
 * then this one.
 *
 * Screen readers hear "<name>, loading" once; the overlay itself is hidden from them and never takes
 * focus, so nothing is trapped behind it.
 */
export function LaunchScreen({
  ready,
  themeReady,
  nativeTimeoutMs = NATIVE_SPLASH_TIMEOUT_MS,
}: {
  ready: boolean;
  themeReady: boolean;
  /** At the latest, the native splash is hidden after this long (tests shorten it). */
  nativeTimeoutMs?: number;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  const [visible, setVisible] = useState(true);
  const [laidOut, setLaidOut] = useState(false);
  const nativeHidden = useRef(false);

  const hideNative = () => {
    if (nativeHidden.current) return;
    nativeHidden.current = true;
    void SplashScreen.hideAsync().catch(() => undefined);
  };

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(i18n().t('app.launch.loading', { name: APP_NAME }));
    const timer = setTimeout(hideNative, nativeTimeoutMs);
    return () => clearTimeout(timer);
  }, []);

  // Hand over from the native splash once this screen has drawn in the person's theme.
  useEffect(() => {
    if (laidOut && themeReady) hideNative();
  }, [laidOut, themeReady]);

  useEffect(() => {
    if (!ready || !visible) return;
    hideNative();
    if (reducedMotion) {
      setVisible(false);
      return;
    }
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: LAUNCH_FADE_MS,
      useNativeDriver: true,
    });
    fade.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => fade.stop();
  }, [ready, reducedMotion, visible, opacity]);

  if (!visible) return null;
  return (
    <Animated.View
      testID="launch-screen"
      onLayout={() => setLaidOut(true)}
      pointerEvents={ready ? 'none' : 'auto'}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        StyleSheet.absoluteFill,
        styles.center,
        { backgroundColor: t.colors.bg, opacity, zIndex: 1000, elevation: 1000 },
      ]}
    >
      <Image
        source={MARK}
        style={{ width: LAUNCH_MARK_SIZE, height: LAUNCH_MARK_SIZE }}
        resizeMode="contain"
      />
      <View style={styles.below}>
        <RNText
          style={[t.text.title, t.font.bold, { color: t.colors.text, textAlign: 'center' }]}
          testID="launch-name"
        >
          {APP_NAME}
        </RNText>
        <ActivityIndicator color={t.colors.muted} style={{ marginTop: t.space[4] }} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  // Below the mark without moving it off the centre, where the native splash draws it.
  below: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    marginTop: 100,
    alignItems: 'center',
  },
});
