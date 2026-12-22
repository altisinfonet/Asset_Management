import { MOBILE_FEDERATED_STATE_PREFIX, mobileFederatedReturnUrl } from '@assettracker/schemas';

/**
 * ED-105: the provider's answer of a sign-in started in the phone app (its `state` starts with `m.`). The callback
 * page does not finish it here: the app finishes it with its own sealed flow.
 */
export function isPhoneSignIn(state: string | null): boolean {
  return Boolean(state?.startsWith(MOBILE_FEDERATED_STATE_PREFIX));
}

/** The app's address with the provider's `code` and `state` (or `error`), and nothing else of the page's address. */
export function appReturnUrl(params: URLSearchParams): string {
  return mobileFederatedReturnUrl(params);
}

/** Opens the app (the phone's system browser window closes on this address). Replaced in tests. */
export function handOffToApp(href: string): void {
  window.location.replace(href);
}
