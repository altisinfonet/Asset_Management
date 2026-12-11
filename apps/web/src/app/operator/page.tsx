import { Suspense } from 'react';
import { OperatorShell } from '@/components/operator/operator-shell';
import { OrganisationsScreen } from './organisations-screen';
import { SupportSessions } from './support-sessions';

/**
 * Operator console home: the organisations. Its filters and sort live in the address (0.6.7), and
 * `useSearchParams` needs Suspense in the static export.
 */
export default function OperatorOrganisationsPage() {
  return (
    <OperatorShell>
      <Suspense fallback={null}>
        <OrganisationsScreen />
      </Suspense>
      {/* M6-TOPS-04 (ED-82): the latest support sessions */}
      <SupportSessions />
    </OperatorShell>
  );
}
