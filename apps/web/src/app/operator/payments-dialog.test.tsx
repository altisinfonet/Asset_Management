import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OperatorShell } from '@/components/operator/operator-shell';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OrganisationsScreen } from './organisations-screen';
import { amountInMinor } from './payments-dialog';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function seedOperatorSession() {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
  });
  setOperatorCsrfToken(undefined);
}

async function openPayments(name: string) {
  await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Payments...' }));
  return screen.findByRole('dialog', { name: `Payments of ${name}` });
}

describe('operator console: Payments... and Refund... (0.7.2)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.history.pushState({}, '', '/operator/');
  });

  it('reads an amount in rupees as paise, in the regional format', () => {
    expect(amountInMinor('1750', 'INR', 'en-IN')).toBe(175_000);
    expect(amountInMinor('1,750.50', 'INR', 'en-IN')).toBe(175_050);
    expect(amountInMinor('1.750,50', 'INR', 'de-DE')).toBe(175_050);
    expect(amountInMinor('0', 'INR', 'en-IN')).toBeUndefined();
    expect(amountInMinor('12.345', 'INR', 'en-IN')).toBeUndefined();
    expect(amountInMinor('abc', 'INR', 'en-IN')).toBeUndefined();
  });

  it('lists the paid payments with their refunds; a partial refund needs a reason and the code; a credit note follows', async () => {
    seedOperatorSession();
    renderApp(
      <OperatorSessionProvider>
        <OperatorShell>
          <OrganisationsScreen />
        </OperatorShell>
      </OperatorSessionProvider>,
    );
    await screen.findByText('Acme Schools');
    const dialog = await openPayments('Acme Schools');
    const rows = await within(dialog).findAllByTestId('operator-payment');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByTestId('operator-refund')).toHaveTextContent('CN/2627/00003');
    // 0.8.3: the location evidence of a payment; a payment refused for it (refunded in full, no invoice)
    expect(within(rows[0]!).getByTestId('operator-payment-location')).toHaveTextContent(
      'Location: billing India, IP India, card India. Decided: India (card_india).',
    );
    expect(within(rows[1]!).queryByTestId('operator-payment-location')).toBeNull();
    expect(within(rows[2]!).getByTestId('operator-payment-refused')).toHaveTextContent(
      'Refused: location',
    );
    const refusedLocation = within(rows[2]!).getByTestId('operator-payment-location');
    expect(refusedLocation).toHaveAttribute('data-mismatch', 'true');
    expect(refusedLocation).toHaveTextContent(
      'Location: billing United States, IP United States, card India. Decided: India (card_india).The evidence disagrees.',
    );
    expect(within(rows[2]!).getByRole('button', { name: /Refund the payment/ })).toBeDisabled();
    expect(within(rows[1]!).getByTestId('operator-payment-refunded')).toHaveTextContent(
      '₹1,000 refunded',
    );
    await expectNoA11yViolations(dialog);

    await userEvent.click(within(rows[0]!).getByRole('button', { name: /Refund the payment/ }));
    const form = await within(dialog).findByTestId('refund-form');
    await userEvent.click(within(form).getByLabelText('Part of it'));
    await userEvent.type(within(form).getByLabelText(/^Amount/), '99999');
    await userEvent.click(within(form).getByRole('button', { name: 'Refund' }));
    expect(await within(form).findByText(/Enter an amount above zero and up to/)).toBeVisible();
    expect(within(form).getByText(/Write why you refund/)).toBeVisible();
    expect(within(form).getByText('Enter the 6 digits of your authenticator app.')).toBeVisible();
    await expectNoA11yViolations(dialog);

    const amount = within(form).getByLabelText(/^Amount/);
    await userEvent.clear(amount);
    await userEvent.type(amount, '1750');
    await userEvent.type(within(form).getByLabelText(/^Reason/), 'Charged twice by mistake.');
    await userEvent.type(within(form).getByLabelText(/^Authenticator code/), '000000');
    await userEvent.click(within(form).getByRole('button', { name: /Refund ₹1,750/ }));
    expect(await within(form).findByText(/That code is not right/)).toBeVisible();
    await userEvent.type(within(form).getByLabelText(/^Authenticator code/), MOCK_OPERATOR.code);
    await userEvent.click(within(form).getByRole('button', { name: /Refund ₹1,750/ }));
    expect(await screen.findByText(/Refunded ₹1,750\. Credit note CN\/2627\//)).toBeVisible();
    await waitFor(() => expect(within(dialog).queryByTestId('refund-form')).toBeNull());
    const after = within(dialog).getAllByTestId('operator-payment');
    expect(within(after[0]!).getByTestId('operator-payment-refunded')).toHaveTextContent(
      '₹1,750 refunded',
    );
    expect(
      operatorState().audit.some(
        (e) => e.action === 'operator.billing.payment_refunded' && e.outcome === 'succeeded',
      ),
    ).toBe(true);
  });
});
