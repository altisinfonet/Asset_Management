import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { HandOverScreen } from './hand-over-screen';

/** `useSearchParams` (the hand-over) needs a Suspense boundary in a static export. */
export default function HandOverPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <HandOverScreen />
    </Suspense>
  );
}
