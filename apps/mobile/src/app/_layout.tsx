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
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OutboxProvider } from '@/lib/outbox-context';
import { SessionProvider } from '@/lib/session';
import { StocktakeMemoryProvider } from '@/lib/stocktake-context';
import { useThemePreferenceState } from '@/lib/theme-preference';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { UpdateGate } from '@/ui/UpdateGate';

/**
 * Root: the theme of the person's choice (System / Light / Dark and the accent colour, ED-55) with Inter and JetBrains Mono
 * (bundled with the app, never fetched; the system font shows until they load), the session (server,
 * sign-in), the retry queue and the stocktake memory bound to it, and a header-less stack; each screen
 * draws its own header. Update required (ED-56) covers the stack while the server refuses this app version.
 */
export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
  });
  const { preference, setPreference, accent, setAccent } = useThemePreferenceState();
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
              <Root />
            </StocktakeMemoryProvider>
          </OutboxProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const t = useTheme();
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
    </>
  );
}
