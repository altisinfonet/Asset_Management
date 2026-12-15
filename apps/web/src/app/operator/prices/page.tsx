import { OperatorShell } from '@/components/operator/operator-shell';
import { PricesScreen } from './prices-screen';

/** 0.8.0 (ED-88): the price list per plan, billing period and currency, and the currency of each paying country. */
export default function OperatorPricesPage() {
  return (
    <OperatorShell>
      <PricesScreen />
    </OperatorShell>
  );
}
