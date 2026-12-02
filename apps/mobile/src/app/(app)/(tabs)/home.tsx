import { router } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { HomeScreen } from '@/screens/HomeScreen';

export default function Home() {
  const { me, api } = useSession();
  const outbox = useOutbox();
  return (
    <HomeScreen
      me={me}
      api={api}
      outbox={outbox}
      onViewQueue={() => router.push('/queue')}
      onScan={() => router.push({ pathname: '/scan', params: { then: '' } })}
      onStart={(kind) => router.push({ pathname: '/scan', params: { then: kind } })}
      onLoaners={() => router.push('/loaners')}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
