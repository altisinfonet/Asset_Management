import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReportsOverviewScreen } from './overview-screen';

/** The Reports overview (founder request 2026-12-08); `useSearchParams` needs a Suspense boundary in a static export. */
export default function ReportsOverviewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <ReportsOverviewScreen />
    </Suspense>
  );
}
