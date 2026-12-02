import { router } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { NewStocktakeScreen } from '@/screens/NewStocktakeScreen';

/** A new stocktake (MOB-06): `/stocktake-new`; started, it opens its counting screen. */
export default function NewStocktakeRoute() {
  const { api, me } = useSession();
  const outbox = useOutbox();
  return (
    <NewStocktakeScreen
      api={api}
      outbox={outbox}
      limited={(me?.location_scope?.locations.length ?? 0) > 0}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/stocktakes'))}
      onStarted={(s) => router.replace({ pathname: '/stocktake/[id]', params: { id: s.id } })}
      onQueued={() => (router.canGoBack() ? router.back() : router.replace('/stocktakes'))}
    />
  );
}
