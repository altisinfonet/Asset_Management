import { Suspense } from 'react';
import { VerifyScreen } from './verify-screen';

/** `?token=` is read with `useSearchParams`, which needs a Suspense boundary in a static export. */
export default function SignupVerifyPage() {
  return (
    <Suspense fallback={null}>
      <VerifyScreen />
    </Suspense>
  );
}
