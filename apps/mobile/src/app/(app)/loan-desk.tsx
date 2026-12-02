import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { LoanDeskScreen } from '@/screens/LoanDeskScreen';

/**
 * The loaner quick flows (MOB-07): `/loan-desk?pool=<id>&mode=lend|return` (a pool's quick check-out
 * and bulk check-in), or `/loan-desk?mode=return` (bulk check-in of any pool).
 */
export default function LoanDeskRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ pool?: string; mode?: string }>();
  const pool = params.pool ? String(params.pool) : null;
  return (
    <LoanDeskScreen
      key={pool ?? 'any'}
      api={api}
      poolId={pool}
      initialMode={params.mode === 'return' ? 'return' : 'lend'}
      outbox={outbox}
      active={focused}
      onViewQueue={() => router.push('/queue')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/loaners'))}
    />
  );
}
