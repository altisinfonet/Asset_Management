import { OperatorShell } from '@/components/operator/operator-shell';
import { OrganisationsScreen } from './organisations-screen';

/** Operator console home: the organisations. */
export default function OperatorOrganisationsPage() {
  return (
    <OperatorShell>
      <OrganisationsScreen />
    </OperatorShell>
  );
}
