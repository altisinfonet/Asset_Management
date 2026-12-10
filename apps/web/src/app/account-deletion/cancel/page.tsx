import { Suspense } from 'react';
import { CancelDeletionScreen } from './cancel-deletion-screen';

/** `?token=` is read with `useSearchParams`, which needs a Suspense boundary in a static export. */
export default function CancelDeletionPage() {
  return (
    <Suspense fallback={null}>
      <CancelDeletionScreen />
    </Suspense>
  );
}
