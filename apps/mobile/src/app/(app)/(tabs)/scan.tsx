import { router, useIsFocused } from 'expo-router';
import { useSession } from '@/lib/session';
import { ScanScreen } from '@/screens/ScanScreen';

export default function Scan() {
  const { api } = useSession();
  const focused = useIsFocused();
  return (
    <ScanScreen
      api={api}
      active={focused}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
