import type { FormSubmitter } from '@/lib/plan/hosted-checkout';
import { mockHostedResult } from './plan-handlers';

/**
 * Stand-in for PayU's hosted page in the mock build (ED-85 phase 2): nothing reaches payu.in. Instead of posting the
 * form, the mock records the answer PayU would have given (as the API's checkout return would) and goes where the
 * API's `303` sends the browser: Settings > Plan and billing with `checkout` and `result`. `result` is `paid` unless
 * a test or the developer sets `localStorage['at-mock-payu']` to `pending` or `failed`. Mock-only.
 */
export const MOCK_PAYU_KEY = 'at-mock-payu';

function result(): 'paid' | 'pending' | 'failed' {
  try {
    const v = globalThis.localStorage?.getItem(MOCK_PAYU_KEY);
    return v === 'pending' || v === 'failed' ? v : 'paid';
  } catch {
    return 'paid';
  }
}

export const mockPayuSubmitter: FormSubmitter = (form) => {
  const checkoutId = form.fields.udf1 ?? '';
  const outcome = result();
  mockHostedResult(checkoutId, outcome);
  const query = new URLSearchParams({ checkout: checkoutId, result: outcome }).toString();
  // a full page load, as the API's 303 after PayU's page is
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/settings/plan/?${query}`);
};
