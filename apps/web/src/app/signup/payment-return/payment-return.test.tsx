import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newOrganisationApi, signupApi } from '@/lib/plan/api';
import { saveHostedStash } from '@/lib/plan/hosted-checkout';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { PaymentReturnScreen } from './payment-return-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const ID = '0193c1a0-0000-7000-8000-000000000051';

/**
 * Back from PayU's hosted page during a paid creation (ED-85 phase 2): the same call again with `checkout_id`, then
 * the dashboard; a failed or pending payment and a lost tab say what to do.
 */
describe('Paid creation: back from PayU', () => {
  const original = window.location;
  let assign: ReturnType<typeof vi.fn>;
  const at = (search: string) => {
    assign = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, search, pathname: '/signup/payment-return/', assign },
    });
  };
  beforeEach(() => {
    resetRouter();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
    vi.restoreAllMocks();
  });

  it('paid: the sign-up call again with the checkout id, then the dashboard', async () => {
    const checkout = vi
      .spyOn(signupApi, 'checkout')
      .mockResolvedValue({} as Awaited<ReturnType<typeof signupApi.checkout>>);
    saveHostedStash({
      checkout_id: ID,
      purpose: 'creation',
      resume: { kind: 'signup', token: 'EXAMPLEonly-token', plan: 'starter', name: 'Oak Valley' },
    });
    at(`?checkout=${ID}&result=paid`);
    renderApp(<PaymentReturnScreen />);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(checkout).toHaveBeenCalledWith('EXAMPLEonly-token', 'starter', 'Oak Valley', {
      checkout_id: ID,
      provider_response: {},
    });
  });

  it('paid: a new organisation in the app is created the same way', async () => {
    const create = vi
      .spyOn(newOrganisationApi, 'create')
      .mockResolvedValue({} as Awaited<ReturnType<typeof newOrganisationApi.create>>);
    saveHostedStash({
      checkout_id: ID,
      purpose: 'creation',
      resume: { kind: 'new-organisation', plan: 'pro', name: 'Hillside Primary' },
    });
    at(`?checkout=${ID}&result=paid`);
    renderApp(<PaymentReturnScreen />);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(create).toHaveBeenCalledWith('Hillside Primary', 'pro', {
      checkout_id: ID,
      provider_response: {},
    });
  });

  it('paid: the Terms box ticked before the payment page is sent again (0.8.6, AUDIT B.129)', async () => {
    const create = vi
      .spyOn(newOrganisationApi, 'create')
      .mockResolvedValue({} as Awaited<ReturnType<typeof newOrganisationApi.create>>);
    saveHostedStash({
      checkout_id: ID,
      purpose: 'creation',
      resume: {
        kind: 'new-organisation',
        plan: 'pro',
        name: 'Hillside Primary',
        acceptTerms: true,
      },
    });
    at(`?checkout=${ID}&result=paid`);
    renderApp(<PaymentReturnScreen />);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(create).toHaveBeenCalledWith(
      'Hillside Primary',
      'pro',
      { checkout_id: ID, provider_response: {} },
      undefined,
      true,
    );
  });

  it('failed: nothing was created, try again from the sign-up link', async () => {
    saveHostedStash({
      checkout_id: ID,
      purpose: 'creation',
      resume: { kind: 'signup', token: 'EXAMPLEonly-token', plan: 'starter' },
    });
    at(`?checkout=${ID}&result=failed`);
    const { container } = renderApp(<PaymentReturnScreen />);
    expect(
      await screen.findByText(
        'The payment did not go through, so nothing was created. You can try again.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute(
      'href',
      '/signup/verify?token=EXAMPLEonly-token',
    );
    await expectNoA11yViolations(container);
  });

  it('another tab (no stash) or a pending payment says what to do', async () => {
    at(`?checkout=${ID}&result=paid`);
    const first = renderApp(<PaymentReturnScreen />);
    expect(
      await screen.findByText(/We could not find the sign-up this payment belongs to/),
    ).toBeVisible();
    first.unmount();
    saveHostedStash({
      checkout_id: ID,
      purpose: 'creation',
      resume: { kind: 'signup', token: 'EXAMPLEonly-token', plan: 'starter' },
    });
    at(`?checkout=${ID}&result=pending`);
    renderApp(<PaymentReturnScreen />);
    expect(await screen.findByText(/Your bank has not confirmed the payment yet/)).toBeVisible();
  });
});
