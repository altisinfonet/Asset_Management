import { Suspense } from 'react';
import { OperatorShell } from '@/components/operator/operator-shell';
import { OperatorSupportRequestsScreen } from './support-requests-screen';

/** ED-83: the Contact support messages of every organisation (`useSearchParams` needs Suspense in the export). */
export default function OperatorSupportRequestsPage() {
  return (
    <OperatorShell>
      <Suspense fallback={null}>
        <OperatorSupportRequestsScreen />
      </Suspense>
    </OperatorShell>
  );
}
