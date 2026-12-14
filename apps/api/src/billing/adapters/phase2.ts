import type { ProviderKind } from './adapter.js';

/**
 * Phase 2 (ED-85): Stripe, Cashfree and PayU. Each becomes a class implementing `PaymentProviderAdapter`
 * (adapter.ts) next to `razorpay.ts`, registered in `ProviderRegistry.build` (providers.service.ts), with its
 * credential fields in `CREDENTIAL_FIELDS` below, its webhook signature in `parseWebhook`, and its fixtures-based unit
 * tests (no network in CI). Until then the operator console lists them as "Coming soon" and adding one answers
 * `422 provider-not-available`.
 *
 * Built: Cashfree (`cashfree.ts`, 0.7.1).
 *
 * TODO(phase 2, Stripe): SetupIntent / PaymentIntent with `setup_future_usage: off_session` for the mandate (India:
 *   Stripe's e-mandate support for Indian cards), charges as off-session PaymentIntents, webhook `Stripe-Signature`
 *   (timestamped HMAC-SHA256), refunds; keys `pk_...` (public) and `sk_...` / `whsec_...` (secret).
 * TODO(phase 2, PayU): standing instruction (SI) on cards / UPI AutoPay via `si_details`, recurring charge by the
 *   `si_transaction` API, the SHA-512 hash of the response; merchant key (public) and salt (secret).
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
  // TODO(phase 2): the real fields of each
  stripe: {
    keyId: 'Publishable key',
    keyIdPattern: /^pk_(test|live)_[A-Za-z0-9]{8,120}$/,
    secrets: ['secret_key', 'webhook_secret'],
    built: false,
  },
  // Cashfree signs its webhooks with the secret key (no separate webhook secret); the mode is the operator's choice
  // (a sandbox app id starts with TEST)
  cashfree: {
    keyId: 'App id',
    keyIdPattern: /^[A-Za-z0-9]{8,64}$/,
    secrets: ['secret_key'],
    built: true,
  },
  payu: {
    keyId: 'Merchant key',
    keyIdPattern: /^[A-Za-z0-9_-]{4,120}$/,
    secrets: ['salt'],
    built: false,
  },
};

/**
 * The mode a Razorpay key id says (`rzp_test_` / `rzp_live_`); a Cashfree sandbox app id (`TEST...`) is test; other
 * kinds and other Cashfree app ids: what the operator chose.
 */
export function modeOfKeyId(kind: ProviderKind, keyId: string | null): 'test' | 'live' | null {
  if (kind === 'razorpay' && keyId) return keyId.startsWith('rzp_live_') ? 'live' : 'test';
  if (kind === 'cashfree' && keyId?.startsWith('TEST')) return 'test';
  if (kind === 'fake') return 'test';
  return null;
}
