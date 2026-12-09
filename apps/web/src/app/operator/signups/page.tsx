import { OperatorShell } from '@/components/operator/operator-shell';
import { SignupsScreen } from './signups-screen';

/** Sign-ups waiting for a second Free organisation, and the sign-up funnel (ED-78). */
export default function OperatorSignupsPage() {
  return (
    <OperatorShell>
      <SignupsScreen />
    </OperatorShell>
  );
}
