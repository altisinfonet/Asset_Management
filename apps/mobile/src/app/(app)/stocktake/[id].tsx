import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { useStocktakeMemory } from '@/lib/stocktake-context';
import { StocktakeScreen } from '@/screens/StocktakeScreen';

/** The counting screen of one stocktake (MOB-06): `/stocktake/<id>`. */
export default function StocktakeRoute() {
  const { api, me } = useSession();
  const outbox = useOutbox();
  const memory = useStocktakeMemory();
  const focused = useIsFocused();
  const { id } = useLocalSearchParams<{ id: string }>();
  const value = String(id ?? '');
  return (
    <StocktakeScreen
      key={value}
      api={api}
      stocktakeId={value}
      outbox={outbox}
      memory={memory}
      permissions={me?.permissions ?? []}
      active={focused}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/stocktakes'))}
      onDone={() => (router.canGoBack() ? router.back() : router.replace('/stocktakes'))}
      onViewQueue={() => router.push('/queue')}
      onOpenAsset={(code) => router.push({ pathname: '/asset/[code]', params: { code } })}
    />
  );
}
