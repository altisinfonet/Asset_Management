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

/**
 * SR-16 (AUDIT B.119): with `localStorage['at-mock-provider-sdk'] = '1'` the stand-ins stay out and the page opens the
 * providers' REAL checkouts (their scripts, frames and form posts), so e2e/csp.spec.ts can check the Content Security
 * Policy against them; the test answers the providers' URLs itself (nothing reaches the providers). Mock-only.
 */
export const MOCK_PROVIDER_SDK_KEY = 'at-mock-provider-sdk';

function realProviders(): boolean {
  try {
    return globalThis.localStorage?.getItem(MOCK_PROVIDER_SDK_KEY) === '1';
  } catch {
    return false;
  }
}

export function startMockWorker(): Promise<unknown> {
  if (!realProviders()) {
    setCheckoutOpener(mockRazorpayOpener);
    setFormSubmitter(mockPayuSubmitter);
  }
  started ??= setupWorker(...handlers).start({
    onUnhandledRequest: 'bypass',
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
  });
  return started;
}
