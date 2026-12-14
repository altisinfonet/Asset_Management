import { createTranslator } from '@/i18n/translator';
import type { CheckoutOutcome, CheckoutPayment, ProviderCheckout } from './razorpay-checkout';
import { CheckoutLoadError } from './razorpay-checkout';

/**
 * Cashfree's hosted subscription checkout in the browser (ED-85, 0.7.1). The API records our subscription and its
 * first payment and answers a `ProviderCheckout` with `provider: 'cashfree'`, Cashfree's `session_id` and the
 * account's `environment` (sandbox or production). This module loads Cashfree's `cashfree.js` (v3) from
 * sdk.cashfree.com on demand (one script tag, once) and calls `subscriptionsCheckout`, which opens Cashfree's page in
 * a NEW TAB: Cashfree's subscription checkout supports no modal or frame (its FAQ), and our static web export cannot
 * take the POST Cashfree sends to a return URL. So this page shows a small dialog while the customer pays there:
 * "I have paid" resolves with our `checkout_id` and Cashfree's `subscription_id`, and the page sends them to the API,
 * which FETCHES the payment from Cashfree with the secret key (nothing here is trusted on its own; an unfinished
 * payment is refused and can be confirmed again). "Cancel" changes nothing; the signed webhook still completes a
 * payment that went through after all.
 *
 * The new tab opens from the person's click (the API's answer comes within the browser's activation window); if it
 * was blocked, "Open the payment page again" opens it from a click in the dialog. No key is in the code: the app id
 * and session come from the API. The mock build and the tests never reach cashfree.com (`setCheckoutOpener`).
 */

/** Cashfree's JS SDK; the edge's form-action allows its checkout hosts (security-headers.mjs). */
export const CASHFREE_SDK_SCRIPT = 'https://sdk.cashfree.com/js/v3/cashfree.js';

interface CashfreeInstance {
  subscriptionsCheckout(options: {
    subsSessionId: string;
    redirectTarget: '_blank' | '_self';
  }): Promise<{ error?: { message?: string }; redirect?: boolean }>;
}

type CashfreeFactory = (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;

let loading: Promise<CashfreeFactory> | null = null;

/** Loads `cashfree.js` once; a failed load can be tried again. */
export function loadCashfree(doc: Document = document): Promise<CashfreeFactory> {
  const ready = (doc.defaultView as (Window & { Cashfree?: CashfreeFactory }) | null)?.Cashfree;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<CashfreeFactory>((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = CASHFREE_SDK_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = (doc.defaultView as (Window & { Cashfree?: CashfreeFactory }) | null)
        ?.Cashfree;
      if (loaded) resolve(loaded);
      else fail();
    };
    const fail = () => {
      script.remove();
      loading = null;
      reject(new CheckoutLoadError());
    };
    script.onerror = fail;
    doc.head.appendChild(script);
  });
  return loading;
}

/** What the API is sent back: our checkout id, with Cashfree's subscription (the API fetches its state). */
export function cashfreePaymentOf(checkout: ProviderCheckout): CheckoutPayment {
  return {
    checkout_id: checkout.checkout_id,
    provider_response: checkout.order_id ? { subscription_id: checkout.order_id } : {},
  };
}

const t = createTranslator().t;

/**
 * The waiting dialog (a native `<dialog>`: this module runs outside React, from any page that starts a checkout).
 * Resolves `paid` ("I have paid") or `dismissed` (Cancel, Escape).
 */
export function waitForCashfree(
  checkout: ProviderCheckout,
  reopen: () => void,
  doc: Document = document,
): Promise<CheckoutOutcome> {
  return new Promise<CheckoutOutcome>((resolve) => {
    const dialog = doc.createElement('dialog');
    dialog.setAttribute('aria-labelledby', 'cashfree-wait-title');
    dialog.setAttribute('aria-describedby', 'cashfree-wait-body');
    dialog.dataset.testid = 'cashfree-wait';
    dialog.className =
      'm-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-6 text-text shadow-lg backdrop:bg-scrim';
    const title = doc.createElement('h2');
    title.id = 'cashfree-wait-title';
    title.className = 'text-lg font-semibold';
    title.textContent = t('plan.checkout.cashfree.title');
    const body = doc.createElement('p');
    body.id = 'cashfree-wait-body';
    body.className = 'mt-2 text-sm text-muted';
    body.textContent = t('plan.checkout.cashfree.body', { amount: amountText(checkout) });
    const again = doc.createElement('button');
    again.type = 'button';
    again.className = 'mt-3 text-sm font-medium text-primary-text underline underline-offset-2';
    again.textContent = t('plan.checkout.cashfree.reopen');
    const actions = doc.createElement('div');
    actions.className = 'mt-6 flex flex-wrap justify-end gap-2';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.className =
      'inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium hover:bg-sunken';
    cancel.textContent = t('plan.checkout.cashfree.cancel');
    const paid = doc.createElement('button');
    paid.type = 'button';
    paid.className =
      'inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-on';
    paid.textContent = t('plan.checkout.cashfree.paid');
    actions.append(cancel, paid);
    dialog.append(title, body, again, actions);

    let done = false;
    const finish = (outcome: CheckoutOutcome) => {
      if (done) return;
      done = true;
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      dialog.remove();
      resolve(outcome);
    };
    again.addEventListener('click', reopen);
    cancel.addEventListener('click', () => finish({ status: 'dismissed' }));
    paid.addEventListener('click', () =>
      finish({ status: 'paid', payment: cashfreePaymentOf(checkout) }),
    );
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish({ status: 'dismissed' });
    });
    doc.body.appendChild(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    paid.focus();
  });
}

function amountText(checkout: ProviderCheckout): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: checkout.currency,
    }).format(checkout.amount / 100);
  } catch {
    return `${checkout.currency} ${(checkout.amount / 100).toFixed(2)}`;
  }
}

/** Opens Cashfree's hosted subscription checkout in a new tab and waits for the person to come back. */
export async function cashfreeOpener(checkout: ProviderCheckout): Promise<CheckoutOutcome> {
  if (!checkout.session_id) throw new CheckoutLoadError();
  const factory = await loadCashfree();
  const cashfree = factory({
    mode: checkout.environment === 'production' ? 'production' : 'sandbox',
  });
  const open = () => {
    void cashfree.subscriptionsCheckout({
      subsSessionId: checkout.session_id!,
      redirectTarget: '_blank',
    });
  };
  open();
  return waitForCashfree(checkout, open);
}
