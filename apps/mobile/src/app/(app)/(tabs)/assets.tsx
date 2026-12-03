import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { AssetsScreen } from '@/screens/AssetsScreen';

/** The Assets tab (0.3.6, ED-55): the list of the assets in scope; a tap opens the card. */
export default function AssetsTab() {
  const { api } = useSession();
  return (
    <AssetsScreen
      api={api}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
