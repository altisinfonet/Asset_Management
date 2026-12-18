import { Suspense } from 'react';
import { FederatedCallback } from '../federated-callback';

/** ED-98: where Microsoft sends the browser back (`/auth/callback/microsoft/`, registered with Microsoft). */
export default function MicrosoftCallbackPage() {
  return (
    <Suspense fallback={null}>
      <FederatedCallback provider="microsoft" />
    </Suspense>
  );
}
