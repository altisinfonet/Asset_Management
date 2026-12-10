import { OperatorShell } from '@/components/operator/operator-shell';
import { OrganisationsScreen } from './organisations-screen';
import { SupportSessions } from './support-sessions';

/** Operator console home: the organisations. */
export default function OperatorOrganisationsPage() {
  return (
    <OperatorShell>
      <OrganisationsScreen />
      {/* M6-TOPS-04 (ED-82): the latest support sessions */}
      <SupportSessions />
    </OperatorShell>
  );
}
