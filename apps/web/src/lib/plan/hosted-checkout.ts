import type { components } from '@assettracker/api-client';

/**
 * A HOSTED checkout (PayU, ED-85 phase 2): the API answers a `ProviderCheckout` with `form` (PayU's page and every
 * field to post, the hash computed on the server: the salt never reaches the browser). The page posts that form, so
 * the browser LEAVES the app for PayU's page; PayU posts it back to the API (`POST /v1/billing/checkout-return/
 * {checkoutId}`), which verifies the answer with PayU and redirects to Settings > Plan and billing (or, for a paid
 * creation, `/signup/payment-return/`) with `checkout` and `result`. Those pages confirm through the API with the
 * session: nothing from the URL is trusted.
 *
 * What the page was doing is kept in `sessionStorage` (this tab only) under `at.hosted-checkout`: the checkout id
 * and, for a paid creation, the call to send again with `checkout_id` (the sign-up's token and chosen name, or the
 * new organisation's name). It is read once on the way back and removed.
 */
export type ProviderCheckout = components['schemas']['ProviderCheckout'];

/** What to do after a paid creation's return: the same call again, with `checkout_id`. */
export type HostedResume =
  | { kind: 'signup'; token: string; plan: 'starter' | 'pro'; name?: string }
  | {
      kind: 'new-organisation';
      plan: 'starter' | 'pro';
      name: string;
      /** 0.8.6 (AUDIT B.129): the person ticked the Terms box the step asked for; sent again on the way back. */
      acceptTerms?: boolean;
    };

export interface HostedCheckoutStash {
  checkout_id: string;
  /** `renewal`: "Approve your renewal" / "Pay now"; `plan`: Change plan; a paid creation: its call. */
  purpose: 'plan' | 'renewal' | 'creation';
  resume?: HostedResume;
  at: number;
}

const STASH_KEY = 'at.hosted-checkout';
/** A stash older than this is ignored (an abandoned payment page). */
const STASH_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function saveHostedStash(stash: Omit<HostedCheckoutStash, 'at'>): void {
  try {
    globalThis.sessionStorage?.setItem(STASH_KEY, JSON.stringify({ ...stash, at: Date.now() }));
  } catch {
    // storage blocked: the return still lands on the right page; a paid creation then asks for the link again
  }
}

/** The stash of THIS checkout (removed once read); null when there is none, it is stale or of another one. */
export function takeHostedStash(checkoutId: string): HostedCheckoutStash | null {
  try {
    const raw = globalThis.sessionStorage?.getItem(STASH_KEY);
    if (!raw) return null;
    const stash = JSON.parse(raw) as HostedCheckoutStash;
    if (stash.checkout_id !== checkoutId) return null;
    globalThis.sessionStorage?.removeItem(STASH_KEY);
    if (typeof stash.at !== 'number' || Date.now() - stash.at > STASH_MAX_AGE_MS) return null;
    return stash;
  } catch {
    return null;
  }
}

export type HostedResult = 'paid' | 'pending' | 'failed';

/** `?checkout=<uuid>&result=paid|pending|failed` of a return, or null. */
export function hostedReturnOf(
  search: string,
): { checkoutId: string; result: HostedResult } | null {
  const params = new URLSearchParams(search);
  const checkoutId = params.get('checkout');
  const result = params.get('result');
  if (!checkoutId || !/^[0-9a-f-]{36}$/i.test(checkoutId)) return null;
  if (result !== 'paid' && result !== 'pending' && result !== 'failed') return null;
  return { checkoutId, result };
}

/** Posts `form` (the browser goes to the provider's page). Tests replace the submitter. */
export type FormSubmitter = (form: NonNullable<ProviderCheckout['form']>) => void;

export const submitForm: FormSubmitter = (form) => {
  const el = document.createElement('form');
  el.method = 'POST';
  el.action = form.action;
  el.acceptCharset = 'UTF-8';
  el.style.display = 'none';
  for (const [name, value] of Object.entries(form.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    el.appendChild(input);
  }
  document.body.appendChild(el);
  el.submit();
};

let submitter: FormSubmitter = submitForm;

/** Tests: a stand-in for the form POST (null: the real one again). */
export function setFormSubmitter(next: FormSubmitter | null): void {
  submitter = next ?? submitForm;
}

/**
 * Leaves for the provider's hosted page: remembers what to do on the way back, then posts the form. The promise
 * never settles: the page is unloading.
 */
export function goToHostedCheckout(
  checkout: ProviderCheckout,
  purpose: HostedCheckoutStash['purpose'],
  resume?: HostedResume,
): Promise<never> {
  if (!checkout.form) return Promise.reject(new Error('Not a hosted checkout.'));
  saveHostedStash({
    checkout_id: checkout.checkout_id,
    purpose,
    ...(resume ? { resume } : {}),
  });
  submitter(checkout.form);
  return new Promise<never>(() => {});
}

/** Sends the browser to a provider's page (Stripe Checkout). Tests replace it. */
export type Navigator = (url: string) => void;

let navigate: Navigator = (url) => window.location.assign(url);

/** Tests: a stand-in for leaving the page (null: the real one again). */
export function setNavigator(next: Navigator | null): void {
  navigate = next ?? ((url) => window.location.assign(url));
}

/**
 * ED-99: Stripe Checkout, a page of Stripe's the browser is SENT to (`redirect_url`, on checkout.stripe.com): the same
 * way back as PayU's (Stripe returns the browser to Settings > Plan and billing, or for a paid creation to
 * `/signup/payment-return/`, with `checkout` and `result`), and the same confirmation through the API with the session.
 */
export function goToRedirectCheckout(
  checkout: ProviderCheckout,
  purpose: HostedCheckoutStash['purpose'],
  resume?: HostedResume,
): Promise<never> {
  const url = checkout.redirect_url;
  if (!url || !/^https:\/\//.test(url))
    return Promise.reject(new Error('Not a redirect checkout.'));
  saveHostedStash({
    checkout_id: checkout.checkout_id,
    purpose,
    ...(resume ? { resume } : {}),
  });
  navigate(url);
  return new Promise<never>(() => {});
}
