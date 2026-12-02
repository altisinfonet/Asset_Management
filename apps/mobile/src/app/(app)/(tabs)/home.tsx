import { router } from 'expo-router';
import { useEffect } from 'react';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { useStocktakeMemory } from '@/lib/stocktake-context';
import { HomeScreen } from '@/screens/HomeScreen';

/**
 * A stocktake left open when the app was killed is reopened once per launch (M3-STK-02 resume); the
 * home keeps a **Continue** card for it afterwards.
 */
let resumedThisLaunch = false;

export default function Home() {
  const { me, api } = useSession();
  const outbox = useOutbox();
  const stocktake = useStocktakeMemory();
  const current = stocktake.ready ? stocktake.current : null;

  useEffect(() => {
    if (!current || resumedThisLaunch) return;
    resumedThisLaunch = true;
    router.push({ pathname: '/stocktake/[id]', params: { id: current } });
  }, [current]);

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
