import { router } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { QueueScreen } from '@/screens/QueueScreen';

/** The retry queue (MOB-10): what waits to be sent from this phone. */
export default function QueueRoute() {
  const outbox = useOutbox();
  return (
    <QueueScreen
      outbox={outbox}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
