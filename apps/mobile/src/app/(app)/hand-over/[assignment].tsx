import { router, useLocalSearchParams } from 'expo-router';
import { can } from '@/lib/home';
import { useSession } from '@/lib/session';
import { HandOverScreen } from '@/screens/HandOverScreen';

/** The receiver confirms on this phone: `/hand-over/<assignment id>` (ED-109). */
export default function HandOverRoute() {
  const { api, me } = useSession();
  const { assignment } = useLocalSearchParams<{ assignment: string }>();
  const id = String(assignment ?? '');
  return (
    <HandOverScreen
      key={id}
      api={api}
      assignmentId={id}
      staffName={me?.user.display_name ?? ''}
      canConfirm={can(me?.permissions ?? [], 'asset:checkout')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
