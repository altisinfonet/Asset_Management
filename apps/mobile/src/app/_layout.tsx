import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import {
  JetBrainsMono_500Medium,
  JetBrainsMono_600SemiBold,
} from '@expo-google-fonts/jetbrains-mono';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { errorReporter, installGlobalErrorHandler } from '@/lib/error-reporting';
import { OutboxProvider } from '@/lib/outbox-context';
import { SessionProvider, useSession } from '@/lib/session';
import { StocktakeMemoryProvider } from '@/lib/stocktake-context';
import { useThemePreferenceState } from '@/lib/theme-preference';
import { LaunchScreen } from '@/ui/LaunchScreen';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { UpdateGate } from '@/ui/UpdateGate';

// M6-MON-01: uncaught errors to error tracking (GlitchTip) when EXPO_PUBLIC_SENTRY_DSN is set; nothing otherwise.
installGlobalErrorHandler(errorReporter);

// Keep the native splash up until the launch screen has drawn in the person's theme (no white flash).
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Root: the theme of the person's choice (System / Light / Dark and the accent colour, ED-55) with Inter and JetBrains Mono
 * (bundled with the app, never fetched; the system font shows until they load), the session (server,
 * sign-in), the retry queue and the stocktake memory bound to it, and a header-less stack; each screen
 * draws its own header. Update required (ED-56) covers the stack while the server refuses this app version.
 * The launch screen covers everything until the fonts, the appearance choices and the session have loaded.
 */
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
  });
  const { preference, setPreference, accent, setAccent, loaded } = useThemePreferenceState();
  // A font that fails to load leaves the system font; it never holds the app.
  const fontsReady = fontsLoaded || fontError != null;
  return (
    <SafeAreaProvider>
      <ThemeProvider
        preference={preference}
        setPreference={setPreference}
        accent={accent}
        setAccent={setAccent}
        fontsLoaded={fontsLoaded}
      >
        <SessionProvider>
          <OutboxProvider>
            <StocktakeMemoryProvider>
              <Root themeReady={loaded} fontsReady={fontsReady} />
            </StocktakeMemoryProvider>
          </OutboxProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({ themeReady, fontsReady }: { themeReady: boolean; fontsReady: boolean }) {
  const t = useTheme();
  const { phase } = useSession();
  return (
    <>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      {/* Update required over everything when the server no longer serves this version (ED-56). */}
      <UpdateGate>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: t.colors.bg },
          }}
        />
      </UpdateGate>
      <LaunchScreen
        themeReady={themeReady}
        ready={themeReady && fontsReady && phase !== 'loading'}
      />
    </>
  );
}
