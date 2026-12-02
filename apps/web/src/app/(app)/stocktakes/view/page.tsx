import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { StocktakeView } from './stocktake-view';

/** `useSearchParams` (the stocktake and its tab) needs a Suspense boundary in a static export. */
export default function StocktakePage() {
  return (
    <Suspense fallback={<Skeleton className="h-8 w-64" />}>
      <StocktakeView />
    </Suspense>
  );
}
