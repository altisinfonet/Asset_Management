import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { RunScreen } from './run-screen';

/** `useSearchParams` (the run, or a preselected connection) needs a Suspense boundary in a static export. */
export default function SnipeItRunPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <RunScreen />
    </Suspense>
  );
}
