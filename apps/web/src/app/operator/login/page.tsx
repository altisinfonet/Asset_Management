import { Suspense } from 'react';
import { OperatorLoginScreen } from './operator-login-screen';

/** Operator sign-in; `useSearchParams` (`reason`) needs a Suspense boundary in a static export. */
export default function OperatorLoginPage() {
  return (
    <Suspense fallback={null}>
      <OperatorLoginScreen />
    </Suspense>
  );
}
