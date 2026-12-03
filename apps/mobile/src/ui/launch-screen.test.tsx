import { tokens } from '@assettracker/ui-tokens';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';
import * as ReactNative from 'react-native';
import { LaunchScreen, NATIVE_SPLASH_TIMEOUT_MS } from './LaunchScreen';
import { ThemeProvider, type ThemePreference } from './theme';

/** The in-app launch screen (0.3.6): over the app until it is ready, then a fade (none with Reduce motion). */
const hidden = { includeHiddenElements: true } as const;
const launch = () => screen.queryByTestId('launch-screen', hidden);

function ui(ready: boolean, { themeReady = true, preference = 'system' as ThemePreference } = {}) {
  return (
    <ThemeProvider preference={preference} setPreference={() => undefined}>
      <LaunchScreen ready={ready} themeReady={themeReady} />
    </ThemeProvider>
  );
}

function reduceMotion(on: boolean) {
  jest.spyOn(ReactNative.AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
}

describe('the launch screen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('shows the mark and the product name until the app is ready, then fades out and is gone', async () => {
    reduceMotion(false);
    const timing = jest.spyOn(ReactNative.Animated, 'timing');
    await render(ui(false));
    expect(launch()).toBeTruthy();
    expect(screen.getByTestId('launch-name', hidden)).toHaveTextContent('Asset Tracker');
    // Still loading: it stays and takes the touches meant for the screen being prepared below.
    expect(launch()!.props.pointerEvents).toBe('auto');
    await screen.rerender(ui(true));
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, useNativeDriver: true }),
    );
    await waitFor(() => expect(launch()).toBeNull());
  });

  it('with Reduce motion it is gone at once, without an animation', async () => {
    reduceMotion(true);
    const timing = jest.spyOn(ReactNative.Animated, 'timing');
    await render(ui(false));
    await act(async () => undefined); // the setting has been read
    await screen.rerender(ui(true));
    expect(launch()).toBeNull();
    expect(timing).not.toHaveBeenCalled();
  });

  it('is announced once ("Asset Tracker, loading") and never takes screen-reader focus', async () => {
    reduceMotion(false);
    const announce = jest.spyOn(ReactNative.AccessibilityInfo, 'announceForAccessibility');
    await render(ui(false));
    await screen.rerender(ui(false));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Asset Tracker, loading');
    const overlay = launch()!;
    expect(overlay.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(overlay.props.accessibilityElementsHidden).toBe(true);
    expect(overlay.props.accessibilityViewIsModal).toBeFalsy();
    // Not reachable by the accessibility tree at all.
    expect(screen.queryByTestId('launch-screen')).toBeNull();
    // While it fades out, touches already go to the app.
    await screen.rerender(ui(true));
    expect(launch()?.props.pointerEvents ?? 'none').toBe('none');
  });

  it('follows the chosen theme: Dark on a light phone draws the dark background', async () => {
    reduceMotion(false);
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('light');
    await render(ui(false, { preference: 'dark' }));
    expect(ReactNative.StyleSheet.flatten(launch()!.props.style).backgroundColor).toBe(
      tokens.mobile.color.dark.bg,
    );
    await screen.rerender(ui(false, { preference: 'light' }));
    expect(ReactNative.StyleSheet.flatten(launch()!.props.style).backgroundColor).toBe(
      tokens.mobile.color.light.bg,
    );
  });

  it('hides the native splash only once it has drawn in the loaded theme (no flash), at most once', async () => {
    reduceMotion(false);
    const hide = jest.mocked(SplashScreen.hideAsync);
    await render(ui(false, { themeReady: false }));
    fireEvent(launch()!, 'layout', { nativeEvent: { layout: { width: 390, height: 844 } } });
    expect(hide).not.toHaveBeenCalled();
    await screen.rerender(ui(false, { themeReady: true }));
    expect(hide).toHaveBeenCalledTimes(1);
    await screen.rerender(ui(true));
    expect(hide).toHaveBeenCalledTimes(1);
  });

  it('never leaves the native splash up: it is hidden after a few seconds whatever happens', async () => {
    reduceMotion(false);
    expect(NATIVE_SPLASH_TIMEOUT_MS).toBe(3000);
    const hide = jest.mocked(SplashScreen.hideAsync);
    await render(
      <ThemeProvider preference="system" setPreference={() => undefined}>
        <LaunchScreen ready={false} themeReady={false} nativeTimeoutMs={20} />
      </ThemeProvider>,
    );
    expect(hide).not.toHaveBeenCalled();
    await waitFor(() => expect(hide).toHaveBeenCalledTimes(1));
    // The launch screen itself still waits for the app.
    expect(launch()).toBeTruthy();
  });
});
