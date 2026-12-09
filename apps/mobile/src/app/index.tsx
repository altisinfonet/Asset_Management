import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useSession } from '@/lib/session';
import { useTheme } from '@/ui/theme';

/** Entry: the stored sign-in decides the first screen (Sign in, or Home when signed in). */
export default function Index() {
  const { phase } = useSession();
  const t = useTheme();
  if (phase === 'sign-in') return <Redirect href="/sign-in" />;
  if (phase === 'signed-in') return <Redirect href="/home" />;
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: t.colors.bg,
      }}
    >
      <ActivityIndicator accessibilityLabel="Loading" color={t.colors.primary.solid} />
    </View>
  );
}
