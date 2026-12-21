import { Suspense } from 'react';
import { OperatorShell } from '@/components/operator/operator-shell';
import { SettingsScreen } from './settings-screen';

/** ED-101: the settings of the whole service (mail account, logo and favicon, general values). */
export default function OperatorSettingsPage() {
  return (
    <OperatorShell>
      {/* `useSearchParams` needs Suspense in a static export */}
      <Suspense>
        <SettingsScreen />
      </Suspense>
    </OperatorShell>
  );
}
