import { router, useLocalSearchParams } from 'expo-router';
import { useSession } from '@/lib/session';
import { ConnectScreen } from '@/screens/ConnectScreen';

export default function Connect() {
  const session = useSession();
  const params = useLocalSearchParams<{ server?: string; tenant?: string }>();
  return (
    <ConnectScreen
      {...(params.server ? { initialUrl: params.server } : {})}
      {...(params.tenant ? { initialTenant: params.tenant } : {})}
      {...(session.server ? { currentServerUrl: session.server.url } : {})}
      onConnected={async (server) => {
        await session.connect(server);
        router.replace('/sign-in');
      }}
      onScanQr={() => router.push('/setup-qr')}
    />
  );
}
