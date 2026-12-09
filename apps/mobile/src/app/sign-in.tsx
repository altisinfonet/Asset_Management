import { Redirect, router } from 'expo-router';
import { IS_DEV } from '@/lib/config';
import { useSession } from '@/lib/session';
import { SignInScreen } from '@/screens/SignInScreen';

export default function SignIn() {
  const session = useSession();
  if (session.phase === 'signed-in') return <Redirect href="/home" />;
  if (!session.auth) return null;
  return (
    <SignInScreen
      auth={session.auth}
      // The address is built in (plan decision 32); a development run names it, to tell a LAN stack apart.
      {...(IS_DEV ? { serverUrl: session.server.url } : {})}
      notice={session.notice}
      onSignedIn={async () => {
        await session.signedIn();
        router.replace('/home');
      }}
    />
  );
}
