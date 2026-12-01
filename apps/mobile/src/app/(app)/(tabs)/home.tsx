import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { HomeScreen } from '@/screens/HomeScreen';

export default function Home() {
  const { me, api } = useSession();
  return (
    <HomeScreen
      me={me}
      api={api}
      onScan={() => router.push('/scan')}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
