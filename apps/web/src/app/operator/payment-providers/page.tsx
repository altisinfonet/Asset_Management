import { OperatorShell } from '@/components/operator/operator-shell';
import { PaymentProvidersScreen } from './payment-providers-screen';

/** ED-85: the payment providers that receive our customers' payments, and the routing rules. */
export default function OperatorPaymentProvidersPage() {
  return (
    <OperatorShell>
      <PaymentProvidersScreen />
    </OperatorShell>
  );
}
