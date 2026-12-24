import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ConfirmReceiptScreen } from './confirm-receipt-screen';

/**
 * The address holds the link's secret. Under the web's header (`strict-origin-when-cross-origin`) every
 * same-origin call of the page (the link, the session check, languages, settings) would send the whole
 * address to the API as `Referer`, and the API logs request headers: this page sends none.
 */
export const metadata: Metadata = { referrer: 'no-referrer' };

/** `?token=` is read with `useSearchParams`, which needs a Suspense boundary in a static export. */
export default function ConfirmReceiptPage() {
  return (
    <Suspense fallback={null}>
      <ConfirmReceiptScreen />
    </Suspense>
  );
}
