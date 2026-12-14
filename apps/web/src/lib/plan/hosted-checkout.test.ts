import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  goToHostedCheckout,
  hostedReturnOf,
  type ProviderCheckout,
  saveHostedStash,
  setFormSubmitter,
  submitForm,
  takeHostedStash,
} from './hosted-checkout';

const ID = '0193c1a0-0000-7000-8000-000000000002';

/** MOCK values only (the real form and hash come from the API). */
const checkout = {
  provider: 'payu',
  provider_id: '0190a6b2-0000-7000-8000-00000000fa01',
  checkout_id: ID,
  key_id: 'EXAMPL',
  order_id: 'atEXAMPLEonly0002',
  customer_id: null,
  recurring: true,
  form: {
    action: 'https://test.payu.in/_payment',
    method: 'POST',
    fields: { key: 'EXAMPL', txnid: 'atEXAMPLEonly0002', amount: '4128.82', hash: 'EXAMPLEonly' },
  },
  amount: 412882,
  currency: 'INR',
  subscription_id: 'sub_0193c1a0000000000000000000000002',
  plan: 'starter',
  interval: 'monthly',
  name: 'Asset Tracker',
  description: 'Starter plan, monthly',
  prefill: { name: null, email: 'maria@example.org' },
  notes: {},
} as ProviderCheckout;

describe('PayU hosted checkout in the browser (ED-85 phase 2)', () => {
  afterEach(() => {
    setFormSubmitter(null);
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('reads only a well-formed return: a uuid and paid, pending or failed', () => {
    expect(hostedReturnOf(`?checkout=${ID}&result=paid`)).toEqual({
      checkoutId: ID,
      result: 'paid',
    });
    expect(hostedReturnOf(`?checkout=${ID}&result=pending`)?.result).toBe('pending');
    expect(hostedReturnOf(`?checkout=${ID}&result=maybe`)).toBeNull();
    expect(hostedReturnOf('?checkout=../../x&result=paid')).toBeNull();
    expect(hostedReturnOf('')).toBeNull();
  });

  it('leaving for PayU keeps what to do on the way back, then posts the form; the promise never settles', async () => {
    const submitted = vi.fn();
    setFormSubmitter(submitted);
    let settled = false;
    void goToHostedCheckout(checkout, 'creation', {
      kind: 'new-organisation',
      plan: 'starter',
      name: 'Hillside Primary',
    }).finally(() => {
      settled = true;
    });
    expect(submitted).toHaveBeenCalledWith(checkout.form);
    await Promise.resolve();
    expect(settled).toBe(false);
    // read once, for this checkout only
    expect(takeHostedStash('0193c1a0-0000-7000-8000-000000000009')).toBeNull();
    expect(takeHostedStash(ID)).toMatchObject({
      checkout_id: ID,
      purpose: 'creation',
      resume: { kind: 'new-organisation', name: 'Hillside Primary' },
    });
    expect(takeHostedStash(ID)).toBeNull();
  });

  it('a stale stash is ignored', () => {
    saveHostedStash({ checkout_id: ID, purpose: 'plan' });
    const raw = JSON.parse(window.sessionStorage.getItem('at.hosted-checkout')!);
    window.sessionStorage.setItem(
      'at.hosted-checkout',
      JSON.stringify({ ...raw, at: Date.now() - 7 * 60 * 60 * 1000 }),
    );
    expect(takeHostedStash(ID)).toBeNull();
  });

  it('the form: hidden fields, POST to PayU, nothing else', () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    submitForm(checkout.form!);
    const form = document.querySelector('form[action="https://test.payu.in/_payment"]')!;
    expect(form.getAttribute('method')?.toUpperCase()).toBe('POST');
    const fields = Object.fromEntries(
      [...form.querySelectorAll('input')].map((i) => [i.name, i.type === 'hidden' ? i.value : '?']),
    );
    expect(fields).toEqual(checkout.form!.fields);
    expect(submit).toHaveBeenCalledOnce();
    form.remove();
  });
});
