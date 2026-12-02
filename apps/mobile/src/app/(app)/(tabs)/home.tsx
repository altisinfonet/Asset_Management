import { router } from 'expo-router';
import { useEffect } from 'react';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { useStocktakeMemory } from '@/lib/stocktake-context';
import { HomeScreen } from '@/screens/HomeScreen';

export default function Home() {
  const { me, api } = useSession();
  const outbox = useOutbox();
  const stocktake = useStocktakeMemory();
  const current = stocktake.ready ? stocktake.current : null;
  const { ready, takeResume } = stocktake;

  // A stocktake left open when the app was killed is reopened once at the start (M3-STK-02 resume);
  // the home keeps a Continue card for the session the person is in.
  useEffect(() => {
    if (!ready) return;
    const id = takeResume();
    if (id) router.push({ pathname: '/stocktake/[id]', params: { id } });
  }, [ready, takeResume]);

  return (
    <HomeScreen
      me={me}
      api={api}
      outbox={outbox}
      onViewQueue={() => router.push('/queue')}
      onScan={() => router.push({ pathname: '/scan', params: { then: '' } })}
      onStart={(kind) => router.push({ pathname: '/scan', params: { then: kind } })}
      onLoaners={() => router.push('/loaners')}
      onStocktake={() => router.push('/stocktakes')}
      onResumeStocktake={
        current ? () => router.push({ pathname: '/stocktake/[id]', params: { id: current } }) : null
      }
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
