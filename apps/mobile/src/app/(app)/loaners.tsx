import { router } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { LoanersScreen } from '@/screens/LoanersScreen';

/** The loaner pools (MOB-07): `/loaners`. */
export default function LoanersRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  return (
    <LoanersScreen
      api={api}
      outbox={outbox}
      onViewQueue={() => router.push('/queue')}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
      onOpenPool={(pool) =>
        router.push({ pathname: '/loan-desk', params: { pool: pool.id, mode: 'lend' } })
      }
      onBulkReturn={() => router.push({ pathname: '/loan-desk', params: { mode: 'return' } })}
    />
  );
}
