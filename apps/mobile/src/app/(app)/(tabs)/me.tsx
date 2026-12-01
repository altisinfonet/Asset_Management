import { router } from 'expo-router';
import { useScanTimings } from '@/lib/scan-timings';
import { useSession } from '@/lib/session';
import { MeScreen } from '@/screens/MeScreen';

export default function MeTab() {
  const session = useSession();
  const timings = useScanTimings();
  return (
    <MeScreen
      me={session.me}
      server={session.server}
      scanTimings={timings}
      onSignOut={async () => {
        await session.signOut();
        router.replace('/sign-in');
      }}
      onChangeServer={async () => {
        await session.forgetServer();
        router.replace('/connect');
      }}
    />
  );
}
