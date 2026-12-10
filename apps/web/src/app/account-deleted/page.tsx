import { Suspense } from 'react';
import { AccountDeletedScreen } from './account-deleted-screen';

/** `?erase=` is read with `useSearchParams`, which needs a Suspense boundary in a static export. */
export default function AccountDeletedPage() {
  return (
    <Suspense fallback={null}>
      <AccountDeletedScreen />
    </Suspense>
  );
}
