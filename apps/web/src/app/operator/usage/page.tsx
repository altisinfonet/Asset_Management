import { Suspense } from 'react';
import { OperatorShell } from '@/components/operator/operator-shell';
import { OperatorUsageScreen } from './usage-screen';

/** M6-TOPS-03, ED-96: usage and errors per organisation (`useSearchParams` needs Suspense in the export). */
export default function OperatorUsagePage() {
  return (
    <OperatorShell>
      <Suspense fallback={null}>
        <OperatorUsageScreen />
      </Suspense>
    </OperatorShell>
  );
}
