import { setupWorker } from 'msw/browser';
import { setCheckoutOpener } from '@/lib/plan/razorpay-checkout';
import { handlers } from './handlers';
import { mockRazorpayOpener } from './razorpay';

/**
 * Service-worker mock API for `pnpm dev:mock` and the e2e build (`pnpm build:mock`). Imported
 * only through the `NEXT_PUBLIC_API_MOCKS` gate in `components/mock-boundary.tsx`.
 * Unhandled requests pass through (in dev they reach the real API proxy). Razorpay Checkout is
 * replaced by the mock's stand-in (ED-79): the mock build never loads razorpay.com.
 */
let started: Promise<unknown> | undefined;

export function startMockWorker(): Promise<unknown> {
  setCheckoutOpener(mockRazorpayOpener);
  started ??= setupWorker(...handlers).start({
    onUnhandledRequest: 'bypass',
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
  });
  return started;
}
