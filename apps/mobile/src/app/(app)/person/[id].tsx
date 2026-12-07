import { router, useLocalSearchParams } from 'expo-router';
import { can } from '@/lib/home';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { PersonScreen } from '@/screens/PersonScreen';

/**
 * A person and the licences they hold (0.5.1): `/person/<id>?name=`, from the loan desk's borrower and
 * the holder on an asset card.
 */
export default function PersonRoute() {
  const { api, me } = useSession();
  const outbox = useOutbox();
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const permissions = me?.permissions ?? [];
  return (
    <PersonScreen
      key={String(id ?? '')}
      api={api}
      personId={String(id ?? '')}
      name={name ? String(name) : null}
      outbox={outbox}
      canReadLicenses={can(permissions, 'license:read')}
      canManageLicenses={can(permissions, 'license:manage')}
      onViewQueue={() => router.push('/queue')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
