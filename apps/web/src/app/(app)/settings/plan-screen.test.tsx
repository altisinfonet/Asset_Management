import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { PlanScreen } from './plan-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function setMockPlan(plan: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan, ...extra }));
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
    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
    expect(screen.getByText('Paid by card')).toBeVisible();
  });

  it('every card lists what the plan includes, from the plan data', async () => {
    setMockPlan({ key: 'free', assetsInUse: 10 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const lines = (key: string) =>
      within(screen.getByTestId(`plan-offer-${key}-features`))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(lines('free')).toEqual([
      'Up to 250 active assets',
      'Up to 25 software licences',
      'Unlimited users',
      'API: 60 requests a minute',
    ]);
    expect(lines('starter')).toEqual([
      'Up to 500 active assets',
      'Unlimited software licences',
      'Unlimited users',
      'Limit a person to a site',
      'API: 120 requests a minute',
    ]);
    expect(lines('pro')).toContain('SAML single sign-on as an add-on');
    expect(lines('pro')).toContain('API: 600 requests a minute');
    expect(lines('enterprise')).toEqual([
      '10,000 active assets or more, by agreement',
      'Unlimited software licences',
      'Unlimited users',
      'Limit a person to a site',
      'SAML single sign-on included',
      'API rate by agreement',
      'Custom limits',
      'Invoiced, with contract terms',
    ]);
  });

  it('no price is decided: Free, Price coming soon, Price on request; a price from the data is shown as it is', async () => {
    setMockPlan({ key: 'free', assetsInUse: 10 });
    seedSession();
    const first = renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const prices = screen.getAllByTestId('plan-offer-price');
    expect(prices).toHaveLength(4);
    expect(prices.map((p) => p.textContent)).toEqual([
      'Free',
      'Price coming soon',
      'Price coming soon',
      'Price on request',
    ]);
    first.unmount();
    setMockPlan({ key: 'free', assetsInUse: 10 }, { prices: { starter: 'GBP 4 a user' } });
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(
      within(screen.getByTestId('plan-offer-starter')).getByTestId('plan-offer-price'),
    ).toHaveTextContent('GBP 4 a user');
    expect(
      within(screen.getByTestId('plan-offer-pro')).getByText('Price coming soon'),
    ).toBeVisible();
  });

  it('the current plan has the badge and no button; bigger plans say Upgrade, Enterprise says Contact us', async () => {
    setMockPlan({ key: 'starter', assetsInUse: 10 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const starter = screen.getByTestId('plan-offer-starter');
    expect(within(starter).getByText('Your plan')).toBeVisible();
    expect(within(starter).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeEnabled();
    const enterprise = screen.getByTestId('plan-offer-enterprise');
    expect(within(enterprise).getByText('Contact us')).toBeVisible();
    expect(within(enterprise).queryByRole('button')).not.toBeInTheDocument();
    // Free cannot be bought: it says so instead of a button
    expect(
      within(screen.getByTestId('plan-offer-free')).getByText('To move to Free, contact us.'),
    ).toBeVisible();
  });

  it('a smaller plan the organisation is over says why and its button is disabled', async () => {
    setMockPlan({ key: 'pro', assetsInUse: 1200 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    const starter = screen.getByTestId('plan-offer-starter');
    expect(
      within(starter).getByText('You have 1,200 active assets; Starter allows 500.'),
    ).toBeVisible();
    const button = within(starter).getByRole('button', { name: 'Move to Starter' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('You have 1,200 active assets; Starter allows 500.');
    // Pro is the current plan: no warning on it
    expect(screen.queryByTestId('plan-offer-pro-over')).not.toBeInTheDocument();
  });

  it('a smaller plan the organisation fits is a Move button that works', async () => {
    setMockPlan({ key: 'pro', assetsInUse: 300 });
    seedSession();
    renderApp(<PlanScreen />);
    await screen.findByTestId('plan-offers');
    expect(screen.queryByTestId('plan-offer-starter-over')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Move to Starter' }));
    expect(await screen.findByRole('heading', { name: 'Starter plan' })).toBeVisible();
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
    expect(screen.queryByRole('button', { name: /^(Upgrade to|Move to)/ })).not.toBeInTheDocument();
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
    expect(screen.queryByRole('button', { name: /^(Upgrade to|Move to)/ })).not.toBeInTheDocument();
  });
});
