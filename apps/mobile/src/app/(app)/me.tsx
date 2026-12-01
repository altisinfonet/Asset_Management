import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { MeScreen } from '@/screens/MeScreen';

export default function MeTab() {
  const session = useSession();
  return (
    <MeScreen
      me={session.me}
      server={session.server}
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
