import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReportsScreen } from './reports-screen';

/** `useSearchParams` needs a Suspense boundary in a static export. */
export default function ReportsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <ReportsScreen />
    </Suspense>
  );
}
