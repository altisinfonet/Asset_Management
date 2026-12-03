import { Suspense } from 'react';
import { OperatorShell } from '@/components/operator/operator-shell';
import { OperatorAuditScreen } from './audit-screen';

/** The operator audit log; `?organisation=` narrows it (`useSearchParams` needs Suspense in the export). */
export default function OperatorAuditPage() {
  return (
    <OperatorShell>
      <Suspense fallback={null}>
        <OperatorAuditScreen />
      </Suspense>
    </OperatorShell>
  );
}
