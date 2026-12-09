import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { PlanScreen } from './plan-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function setMockPlan(plan: Record<string, unknown>) {
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan }));
}

describe('Settings > Plan and billing (ED-77)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('a Free plan near its limit: usage bars, the warning, what it includes, the placeholder checkout', async () => {
    setMockPlan({ key: 'free', assetsInUse: 232 });
    seedSession();
    const { container } = renderApp(<PlanScreen />);
    expect(await screen.findByRole('heading', { name: 'Free plan' })).toBeVisible();
    expect(screen.getByText('Nothing to pay')).toBeVisible();
    const meter = within(screen.getByTestId('plan-meter-assets')).getByRole('meter', {
      name: 'Active assets',
    });
    expect(meter).toHaveAttribute('aria-valuetext', expect.stringMatching(/^\d+ of \d+$/));
    expect(
      screen.getByText(/You are using \d+ of \d+ active assets on the Free plan\./),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('plan-includes')).getByText('Up to 250 active assets'),
    ).toBeVisible();
    expect(screen.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    // prices are not decided (F-23): no price on any card
    expect(screen.queryByText(/[$€£₹]\s?\d/)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Choose Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
    expect(screen.getByText('Paid by card')).toBeVisible();
  });

  it('an invoiced plan is managed by the account manager: no card form, no buttons', async () => {
    setMockPlan({
      key: 'pro',
      payment: 'invoiced',
      contractStart: '2027-01-01',
      contractEnd: '2027-12-31',
    });
    seedSession();
    renderApp(<PlanScreen />);
    expect(await screen.findByText('Your plan is managed by your account manager.')).toBeVisible();
    expect(screen.queryByTestId('plan-offers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Choose/ })).not.toBeInTheDocument();
    expect(screen.getByText('Invoiced by us')).toBeVisible();
    expect(screen.getByText(/^Ends /)).toBeVisible();
  });

  it('without a payment provider: online payment is not available yet', async () => {
    setMockPlan({ key: 'free', noCheckout: true });
    seedSession();
    renderApp(<PlanScreen />);
    expect(
      await screen.findByText(
        'Online payment is not available yet. Contact us to change your plan.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Choose/ })).not.toBeInTheDocument();
  });
});
