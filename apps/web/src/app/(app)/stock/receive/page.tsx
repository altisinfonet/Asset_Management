import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ReceiveScreen } from './receive-screen';

/** `useSearchParams` (the preselected model) needs a Suspense boundary in a static export. */
export default function StockReceivePage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <ReceiveScreen />
    </Suspense>
  );
}
