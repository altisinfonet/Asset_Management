import { router } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { LoanersScreen } from '@/screens/LoanersScreen';

/** The loaner pools (MOB-07): `/loaners`, the Loaners tab since 0.3.6 (ED-55; no Back link). */
export default function LoanersRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  return (
    <LoanersScreen
      api={api}
      outbox={outbox}
      onViewQueue={() => router.push('/queue')}
      onOpenPool={(pool) =>
        router.push({ pathname: '/loan-desk', params: { pool: pool.id, mode: 'lend' } })
      }
      onBulkReturn={() => router.push({ pathname: '/loan-desk', params: { mode: 'return' } })}
    />
  );
}
