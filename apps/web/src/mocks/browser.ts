import { setupWorker } from 'msw/browser';
import { setFormSubmitter } from '@/lib/plan/hosted-checkout';
import { setCheckoutOpener } from '@/lib/plan/razorpay-checkout';
import { handlers } from './handlers';
import { mockPayuSubmitter } from './payu';
import { mockRazorpayOpener } from './razorpay';

/**
 * Service-worker mock API for `pnpm dev:mock` and the e2e build (`pnpm build:mock`). Imported
 * only through the `NEXT_PUBLIC_API_MOCKS` gate in `components/mock-boundary.tsx`.
 * Unhandled requests pass through (in dev they reach the real API proxy). Razorpay Checkout is
 * replaced by the mock's stand-in (ED-79), PayU's hosted page by another (ED-85): the mock build never loads
 * razorpay.com or payu.in.
 */
let started: Promise<unknown> | undefined;

export function startMockWorker(): Promise<unknown> {
  setCheckoutOpener(mockRazorpayOpener);
  setFormSubmitter(mockPayuSubmitter);
  started ??= setupWorker(...handlers).start({
    onUnhandledRequest: 'bypass',
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
  });
  return started;
}
