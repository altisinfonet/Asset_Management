import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { PricesScreen } from './prices-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function signIn() {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
  });
  setOperatorCsrfToken(undefined);
}

const renderScreen = () =>
  renderApp(
    <OperatorSessionProvider>
      <PricesScreen />
    </OperatorSessionProvider>,
  );

const lastAudit = () => operatorState().audit[0]!;

describe('Operator console: Prices (0.8.0, ED-88)', () => {
  beforeEach(() => {
    resetRouter();
    signIn();
  });

  it('lists the price per plan, period and currency before tax, and the currency of each paying country', async () => {
    const { container } = renderScreen();
    const table = await screen.findByRole('table', { name: 'Price list' });
    const inr = within(table).getByRole('row', { name: /INR/ });
    expect(inr).toHaveTextContent('₹3,499');
    expect(inr).toHaveTextContent('₹1,09,990');
    expect(screen.getByTestId('price-defaults')).toHaveTextContent('INR: IN');
    expect(screen.getByTestId('price-defaults')).toHaveTextContent('EUR: the 25 euro countries');
    expect(screen.getByTestId('price-defaults')).toHaveTextContent('USD: every other country');
    // EUR, GBP and USD have no prices: their customers pay in INR (a warning, never blocking)
    expect(screen.getByTestId('price-warnings')).toHaveTextContent(
      'EUR has no prices yet: the customers whose country pays in EUR pay in INR until you add them.',
    );
    expect(screen.getByTestId('price-countries-empty')).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('Add currency with the authenticator code: a wrong code is said on the field; a missing plan is warned about', async () => {
    renderScreen();
    await screen.findByRole('table', { name: 'Price list' });
    await userEvent.click(screen.getByRole('button', { name: 'Add currency' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a currency' });
    await userEvent.type(within(dialog).getByLabelText(/^Currency/), 'eur');
    await userEvent.type(within(dialog).getByLabelText(/^Starter, monthly/), '39');
    await userEvent.type(within(dialog).getByLabelText(/^Starter, yearly/), '390');
    await userEvent.type(within(dialog).getByLabelText(/^Pro, monthly/), '119');
    await userEvent.type(within(dialog).getByLabelText(/^Authenticator code/), '000000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save prices' }));
    expect(await within(dialog).findByText(/code is not right|wrong/i)).toBeVisible();
    expect(lastAudit()).toMatchObject({
      action: 'operator.billing.prices_updated',
      outcome: 'failed',
    });
    await userEvent.type(within(dialog).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save prices' }));
    expect(await screen.findByText('The prices were saved.')).toBeVisible();
    const eur = within(screen.getByRole('table', { name: 'Price list' })).getByRole('row', {
      name: /EUR/,
    });
    expect(eur).toHaveTextContent('€39');
    expect(eur).toHaveTextContent('Not sold');
    expect(screen.getByTestId('price-warnings')).toHaveTextContent(
      'Pro, yearly has no price in EUR: customers who pay in EUR cannot buy it',
    );
    expect(lastAudit()).toMatchObject({
      action: 'operator.billing.prices_updated',
      outcome: 'succeeded',
    });
  });

  it('checks of the amounts (0.8.6): yearly against monthly, the plan ladder, a currency out of line; never blocking', async () => {
    const { container } = renderScreen();
    await screen.findByRole('table', { name: 'Price list' });
    expect(screen.queryByTestId('price-checks')).toBeNull(); // the INR list is fine
    await userEvent.click(screen.getByRole('button', { name: 'Add currency' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a currency' });
    await userEvent.type(within(dialog).getByLabelText(/^Currency/), 'gbp');
    await userEvent.type(within(dialog).getByLabelText(/^Starter, monthly/), '330');
    await userEvent.type(within(dialog).getByLabelText(/^Starter, yearly/), '4000');
    await userEvent.type(within(dialog).getByLabelText(/^Pro, monthly/), '99');
    await userEvent.type(within(dialog).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save prices' }));
    expect(await screen.findByText('The prices were saved.')).toBeVisible();
    const checks = screen.getByTestId('price-checks');
    expect(checks).toHaveTextContent(
      'Starter in GBP: the yearly price is more than 12 monthly payments (12.1), so paying yearly costs more than paying monthly.',
    );
    expect(checks).toHaveTextContent('Pro is not more expensive than Starter in GBP (monthly).');
    expect(checks).toHaveTextContent('Starter, monthly: GBP is about 10.1 times higher than INR.');
    expect(screen.getByText(/approximate exchange rates written into the app/)).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('an increase: the notices are sent and existing subscriptions keep their price for 30 days', async () => {
    renderScreen();
    await screen.findByRole('table', { name: 'Price list' });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit the prices in INR' }));
    const dialog = await screen.findByRole('dialog', { name: 'Prices in INR' });
    const starter = within(dialog).getByLabelText(/^Starter, monthly/);
    expect(starter).toHaveValue('3499.00');
    await userEvent.clear(starter);
    await userEvent.type(starter, '3999');
    await userEvent.type(within(dialog).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save prices' }));
    const notices = await screen.findByTestId('price-notices');
    expect(notices).toHaveTextContent(
      /Starter, monthly: ₹3,499 to ₹3,999 from .+\. 2 subscriptions told \(2 emails sent\)\./,
    );
    expect(screen.getByTestId('price-under-notice')).toHaveTextContent(/Existing: ₹3,499 until/);
  });

  it('an exception: a country pays in another currency; a currency without prices is warned about', async () => {
    renderScreen();
    const section = await screen.findByTestId('price-countries');
    await userEvent.click(within(section).getByRole('button', { name: 'Add exception' }));
    // a searchable country list in the reader's language, with the code; the code is what is stored
    await userEvent.type(
      within(section).getByRole('combobox', { name: 'Country of exception 1' }),
      'switz',
    );
    await userEvent.click(await screen.findByRole('option', { name: 'Switzerland (CH)' }));
    await userEvent.click(
      within(section).getByRole('combobox', { name: 'Currency of exception 1' }),
    );
    await userEvent.click(await screen.findByRole('option', { name: 'EUR' }));
    await userEvent.click(within(section).getByRole('button', { name: 'Save exceptions' }));
    expect(await screen.findByText('The exceptions were saved.')).toBeVisible();
    expect(screen.getByTestId('price-warnings')).toHaveTextContent(
      'Switzerland (CH) pays in EUR, which has no prices yet: its customers pay in INR until you add EUR prices.',
    );
    expect(lastAudit()).toMatchObject({ action: 'operator.billing.currency_rules_updated' });
    expect(JSON.stringify(lastAudit().detail)).toContain('"CH"');
  });
});
