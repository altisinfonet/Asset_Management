import type { ProviderKind } from './adapter.js';

/**
 * Phase 2 of ED-85 is complete: Cashfree and PayU (0.7.1), Paddle (0.8.4, ED-89) and Stripe (0.8.7, ED-99:
 * `stripe.ts`, Stripe Billing with Stripe Checkout; Stripe runs the subscription, we invoice). Each kind is a class
 * implementing `PaymentProviderAdapter` (adapter.ts), registered in `buildAdapter` (providers.service.ts), with its
 * credential fields in `CREDENTIAL_FIELDS` below, its webhook signature in `parseWebhook`, and its unit tests (no
 * network in CI). A kind not built would be listed as "Coming soon" (adding one answers `422 provider-not-available`).
 */

/** The credential fields an operator enters per kind: the public key id's label and the secret fields. */
export const CREDENTIAL_FIELDS: Record<
  ProviderKind,
  { keyId: string | null; keyIdPattern: RegExp | null; secrets: readonly string[]; built: boolean }
> = {
  razorpay: {
    keyId: 'Key id',
    keyIdPattern: /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/,
    secrets: ['key_secret', 'webhook_secret'],
    built: true,
  },
  fake: { keyId: null, keyIdPattern: null, secrets: ['webhook_secret'], built: true },
  // Stripe (ED-99, `stripe.ts`): the PUBLISHABLE key is public (`pk_test_...` / `pk_live_...`: it says the mode); the
  // secret key (`sk_...`, or a restricted key `rk_...` with only the permissions we use) and the webhook endpoint's
  // signing secret (`whsec_...`) are secrets (https://docs.stripe.com/keys, /webhooks#verify-events).
  stripe: {
    keyId: 'Publishable key',
    keyIdPattern: /^pk_(test|live)_[A-Za-z0-9]{8,200}$/,
    secrets: ['secret_key', 'webhook_secret'],
    built: true,
  },
  // Cashfree signs its webhooks with the secret key (no separate webhook secret); the mode is the operator's choice
  // (a sandbox app id starts with TEST)
  cashfree: {
    keyId: 'App id',
    keyIdPattern: /^[A-Za-z0-9]{8,64}$/,
    secrets: ['secret_key'],
    built: true,
  },
  // PayU India (built, `payu.ts`): the merchant key (public: it is posted with the hosted checkout) and the salt
  // (secret: every hash; also checks PayU's webhooks, which carry the same reverse hash). No client id or secret: the
  // checkout and the server API (`postservice`) take only the key and the salt.
  payu: {
    keyId: 'Merchant key',
    keyIdPattern: /^[A-Za-z0-9]{4,20}$/,
    secrets: ['salt'],
    built: true,
  },
  // Paddle Billing (ED-89, `paddle.ts`), a Merchant of Record: the CLIENT-SIDE token is public (Paddle.js opens the
  // checkout with it: "Limited to opening checkouts, previewing prices, and previewing transactions"; `test_...` in
  // the sandbox, `live_...`), the API key (`pdl_sdbx_apikey_...` / `pdl_live_apikey_...`) and the notification
  // destination's secret key (`pdl_ntfset_...`, signs the webhooks) are secrets
  // (https://developer.paddle.com/api-reference/about/authentication, /webhooks/signature-verification).
  paddle: {
    keyId: 'Client-side token',
    keyIdPattern: /^(test|live)_[A-Za-z0-9]{10,64}$/,
    secrets: ['api_key', 'webhook_secret'],
    built: true,
  },
};

/**
 * The mode a Razorpay key id says (`rzp_test_` / `rzp_live_`); a Cashfree sandbox app id (`TEST...`) is test; other
 * kinds and other Cashfree app ids: what the operator chose.
 */
export function modeOfKeyId(kind: ProviderKind, keyId: string | null): 'test' | 'live' | null {
  if (kind === 'razorpay' && keyId) return keyId.startsWith('rzp_live_') ? 'live' : 'test';
  if (kind === 'cashfree' && keyId?.startsWith('TEST')) return 'test';
  // ED-89: Paddle's client-side token says its environment (`test_` sandbox, `live_` production)
  if (kind === 'paddle' && keyId) return keyId.startsWith('live_') ? 'live' : 'test';
  // ED-99: Stripe's publishable key says its mode (`pk_live_` / `pk_test_`)
  if (kind === 'stripe' && keyId) return keyId.startsWith('pk_live_') ? 'live' : 'test';
  if (kind === 'fake') return 'test';
  return null;
}
