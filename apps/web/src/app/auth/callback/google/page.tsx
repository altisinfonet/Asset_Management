import { Suspense } from 'react';
import { FederatedCallback } from '../federated-callback';

/** ED-98: where Google sends the browser back (`/auth/callback/google/`, registered with Google). */
export default function GoogleCallbackPage() {
  return (
    <Suspense fallback={null}>
      <FederatedCallback provider="google" />
    </Suspense>
  );
}
