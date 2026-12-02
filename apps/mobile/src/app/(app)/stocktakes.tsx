import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { StocktakesScreen } from '@/screens/StocktakesScreen';

/** The stocktakes (MOB-06): `/stocktakes`, read again whenever it comes back to the front. */
export default function StocktakesRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  const [signal, setSignal] = useState(0);
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) setSignal((n) => n + 1);
      focusedOnce.current = true;
    }, []),
  );
  return (
    <StocktakesScreen
      api={api}
      outbox={outbox}
      reloadSignal={signal}
      onViewQueue={() => router.push('/queue')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
      onOpen={(s) => router.push({ pathname: '/stocktake/[id]', params: { id: s.id } })}
      onNew={() => router.push('/stocktake-new')}
    />
  );
}
