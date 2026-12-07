import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { LicenseView } from './license-view';

/** `useSearchParams` needs a Suspense boundary in a static export; the fallback is what is prerendered. */
export default function LicenseViewPage() {
  return (
    <Suspense fallback={<Skeleton className="h-8 w-64" />}>
      <LicenseView />
    </Suspense>
  );
}
