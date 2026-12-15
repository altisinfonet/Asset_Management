import { OperatorShell } from '@/components/operator/operator-shell';
import { LanguagesScreen } from './languages-screen';

/** ED-87: the languages customers may choose, switched on by the operator (no release needed). */
export default function OperatorLanguagesPage() {
  return (
    <OperatorShell>
      <LanguagesScreen />
    </OperatorShell>
  );
}
