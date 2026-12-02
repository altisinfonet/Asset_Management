import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { OutboxProvider } from '@/lib/outbox-context';
import { SessionProvider } from '@/lib/session';
import { StocktakeMemoryProvider } from '@/lib/stocktake-context';
import { useTheme } from '@/ui/theme';

/**
 * Root: the session (server, sign-in), the retry queue and the stocktake memory bound to it, and a
 * header-less stack; each screen draws its own header.
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <OutboxProvider>
          <StocktakeMemoryProvider>
            <Root />
          </StocktakeMemoryProvider>
        </OutboxProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const t = useTheme();
  return (
    <>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.colors.bg },
        }}
      />
    </>
  );
}
