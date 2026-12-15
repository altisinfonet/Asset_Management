import { browserCountry } from '@/lib/country';
import { browserTimeZone } from '@/lib/time-zone';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateOrganisationDialog } from '@/components/app-shell/create-organisation-dialog';
import { MOCK_ACCOUNTS, MOCK_SIGNUP_TOKENS } from '@/mocks/fixtures';
import { MOCK_CHOICE_PROVIDERS } from '@/mocks/plan-handlers';
import { MOCK_RAZORPAY_KEY } from '@/mocks/razorpay';
import { server } from '@/mocks/server';
import { findUser, loadState } from '@/mocks/state';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { VerifyScreen } from './verify/verify-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/**
 * Paid creation with Razorpay (ED-79): the first call answers `202 payment_required` and creates nothing;
 * the checkout (the mock's stand-in) pays and the SAME call is sent again with Razorpay's three values.
 */
function razorpay(extra: Record<string, unknown> = {}) {
  window.localStorage.setItem(
    'at-mock-plan',
    JSON.stringify({ plan: { key: 'pro', provider: 'razorpay' }, ...extra }),
  );
}

/** Records the bodies of the creating call, to see the second one repeat the first with the payment. */
function recordBodies(path: string): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname === path) {
      void request
        .clone()
        .json()
        .then((b: Record<string, unknown>) => bodies.push(b));
    }
  });
  return bodies;
}

async function secondFreeStep() {
  window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.second}`);
  renderApp(<VerifyScreen />);
  await userEvent.type(await screen.findByLabelText(/^Organisation name/), 'Hillside Primary');
  await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
  expect(
    await screen.findByRole('heading', { name: 'You already have a Free organisation' }),
  ).toBeVisible();
}

describe('sign-up: a paid organisation with Razorpay (ED-79)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    server.events.removeAllListeners();
  });

  it('202 opens the checkout, then the same request with the three values creates it and signs in', async () => {
    razorpay();
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    expect(screen.queryByText(/Placeholder checkout/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual({
      token: MOCK_SIGNUP_TOKENS.second,
      plan: 'pro',
      organisation_name: 'Hillside Primary',
      // ED-84: the new organisation starts on the browser's time zone
      time_zone: browserTimeZone(),
      // ED-86: and in the browser's country
      country: browserCountry(),
      // 0.7.1: no mobile number yet, so UPI AutoPay is chosen first
      method: 'upi',
    });
    expect(bodies[1]).toMatchObject({
      ...bodies[0],
      // ED-85: our checkout id with Razorpay's order, payment and signature
      checkout_id: expect.any(String),
      razorpay_payment_id: expect.stringMatching(/^pay_EXAMPLEonly/),
      razorpay_order_id: expect.stringMatching(/^order_EXAMPLEonly/),
      razorpay_signature: expect.any(String),
    });
  });

  it('0.7.1: Pay by card asks for the mobile number a card e-mandate needs; a restricted provider shows no choice', async () => {
    razorpay();
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    const choice = screen.getByTestId('payment-method-choice');
    expect(within(choice).getByRole('radio', { name: /UPI AutoPay/ })).toBeChecked();
    await userEvent.click(within(choice).getByRole('radio', { name: /Pay by card/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    // no number yet: asked for, nothing sent
    expect(await screen.findByText(/Enter a mobile number to pay by card/)).toBeVisible();
    expect(bodies).toHaveLength(0);
    await userEvent.type(screen.getByLabelText(/^Mobile number/), '+91 90000 90000');
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies[0]).toMatchObject({ method: 'card', phone: '+919000090000' });
  });

  it('0.7.1: a provider restricted to UPI AutoPay shows no choice', async () => {
    razorpay();
    const stored = JSON.parse(window.localStorage.getItem('at-mock-plan')!);
    stored.plan.paymentMethods = ['upi'];
    window.localStorage.setItem('at-mock-plan', JSON.stringify(stored));
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    expect(screen.queryByTestId('payment-method-choice')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies[0]).not.toHaveProperty('method');
  });

  it('0.7.2: a provider that needs the mobile number for every payment asks for it with UPI AutoPay too', async () => {
    razorpay();
    const stored = JSON.parse(window.localStorage.getItem('at-mock-plan')!);
    stored.plan.phoneRequired = true;
    window.localStorage.setItem('at-mock-plan', JSON.stringify(stored));
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    // UPI AutoPay is chosen first, and the number is asked all the same, with why
    const field = await screen.findByLabelText(/^Mobile number/);
    expect(screen.getByText(/Needed for every payment/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    expect(await screen.findByText(/Enter your mobile number/)).toBeVisible();
    expect(bodies).toHaveLength(0);
    await userEvent.type(field, '+91 90000 90017');
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies[0]).toMatchObject({ method: 'upi', phone: '+919000090017' });
  });

  it('0.7.2: with no method choice, the mobile number is still asked when the provider needs it', async () => {
    razorpay();
    const stored = JSON.parse(window.localStorage.getItem('at-mock-plan')!);
    stored.plan.paymentMethods = ['upi'];
    stored.plan.phoneRequired = true;
    window.localStorage.setItem('at-mock-plan', JSON.stringify(stored));
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    expect(screen.queryByTestId('payment-method-choice')).toBeNull();
    await userEvent.type(await screen.findByLabelText(/^Mobile number/), '+919000090018');
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies[0]).toMatchObject({ phone: '+919000090018' });
    expect(bodies[0]).not.toHaveProperty('method');
  });

  it('0.8.0: the customer chooses the payment provider (the first preselected); its methods and mobile number follow', async () => {
    razorpay();
    const stored = JSON.parse(window.localStorage.getItem('at-mock-plan')!);
    stored.plan.providers = MOCK_CHOICE_PROVIDERS.slice(0, 2);
    window.localStorage.setItem('at-mock-plan', JSON.stringify(stored));
    const bodies = recordBodies('/v1/signup/checkout');
    await secondFreeStep();
    const providers = screen.getByTestId('payment-provider-choice');
    expect(within(providers).getByRole('radio', { name: /Razorpay/ })).toBeChecked();
    // Razorpay: the mobile number only for a card
    expect(screen.queryByLabelText(/^Mobile number/)).toBeNull();
    await userEvent.click(within(providers).getByRole('radio', { name: /Cashfree Payments/ }));
    // Cashfree needs it for every payment
    const field = await screen.findByLabelText(/^Mobile number/);
    await userEvent.type(field, '+91 90000 90019');
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(bodies[0]).toMatchObject({
      method: 'upi',
      phone: '+919000090019',
      provider_id: MOCK_CHOICE_PROVIDERS[1]!.id,
    });
  });

  it('closing the payment page stays on the step with a note; nothing is created', async () => {
    razorpay();
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'dismiss');
    await secondFreeStep();
    await userEvent.click(screen.getByRole('button', { name: 'Create on Starter' }));
    expect(await screen.findByTestId('signup-not-paid')).toHaveTextContent(
      'The payment page was closed. Nothing was paid and nothing was created.',
    );
    expect(loadState().session).toBeFalsy();
    expect(screen.getByRole('button', { name: 'Create on Starter' })).toBeEnabled();
  });

  it('a payment that does not verify shows the API detail', async () => {
    razorpay();
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'bad-signature');
    await secondFreeStep();
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    expect(
      await screen.findByText(/The payment could not be verified, so nothing was changed\./),
    ).toBeVisible();
    expect(loadState().session).toBeFalsy();
  });
});

describe('Create an organisation in the user menu with Razorpay (ED-79)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.sessionStorage.clear();
    server.events.removeAllListeners();
  });

  it('pays, then the same request creates it and switches there', async () => {
    razorpay({ inAppFreeUsed: true });
    seedSession(MOCK_ACCOUNTS.owner);
    const bodies = recordBodies('/v1/auth/new-organisation');
    const reload = vi.fn();
    renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
    const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
    await userEvent.type(await within(dialog).findByLabelText(/^Organisation name/), 'Third Site');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Create on Starter' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Third Site');
    // the Free attempt, the 202, then the paid repeat
    expect(bodies.map((b) => [b.plan ?? 'free', 'razorpay_signature' in b])).toEqual([
      ['free', false],
      ['starter', false],
      ['starter', true],
    ]);
  });

  it('a closed payment page leaves the dialog with a note', async () => {
    razorpay({ inAppFreeUsed: true });
    window.localStorage.setItem(MOCK_RAZORPAY_KEY, 'dismiss');
    seedSession(MOCK_ACCOUNTS.owner);
    const reload = vi.fn();
    renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
    const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
    await userEvent.type(await within(dialog).findByLabelText(/^Organisation name/), 'Third Site');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Create on Pro' }));
    expect(await within(dialog).findByTestId('signup-not-paid')).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it('without Razorpay (the fake provider) the first 201 is the answer: no checkout', async () => {
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ inAppFreeUsed: true }));
    seedSession(MOCK_ACCOUNTS.owner);
    let paidRepeat = false;
    server.use(
      http.post('/v1/auth/new-organisation', async ({ request }) => {
        if ('razorpay_signature' in ((await request.clone().json()) as object)) paidRepeat = true;
        return undefined;
      }),
    );
    const reload = vi.fn();
    renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
    const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
    await userEvent.type(await within(dialog).findByLabelText(/^Organisation name/), 'Fourth Site');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(paidRepeat).toBe(false);
  });
});
