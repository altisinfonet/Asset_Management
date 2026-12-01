import { Redirect, router } from 'expo-router';
import { useSession } from '@/lib/session';
import { SignInScreen } from '@/screens/SignInScreen';

export default function SignIn() {
  const session = useSession();
  if (session.phase === 'connect' || !session.server) return <Redirect href="/connect" />;
  if (session.phase === 'signed-in') return <Redirect href="/home" />;
  if (!session.auth) return null;
  return (
    <SignInScreen
      auth={session.auth}
      serverUrl={session.server.url}
      {...(session.server.tenant ? { organisation: session.server.tenant } : {})}
      notice={session.notice}
      onSignedIn={async () => {
        await session.signedIn();
        router.replace('/home');
      }}
      onChangeServer={() => {
        void session.forgetServer().then(() => router.replace('/connect'));
      }}
    />
  );
}
