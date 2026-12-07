import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { LicensesScreen } from './licenses-screen';

/** `useSearchParams` needs a Suspense boundary in a static export. */
export default function LicensesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <LicensesScreen />
    </Suspense>
  );
}
