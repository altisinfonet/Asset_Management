import { Suspense } from 'react';
import { ConfirmDeletionScreen } from './confirm-deletion-screen';

/** `?token=` is read with `useSearchParams`, which needs a Suspense boundary in a static export. */
export default function ConfirmDeletionPage() {
  return (
    <Suspense fallback={null}>
      <ConfirmDeletionScreen />
    </Suspense>
  );
}
