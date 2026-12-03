import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OperatorShell } from '@/components/operator/operator-shell';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OrganisationsScreen } from './organisations-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** An operator session in the mock API (what the `__Host-at_operator` cookie would be). */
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

function renderConsole() {
  return renderApp(
    <OperatorSessionProvider>
      <OperatorShell>
        <OrganisationsScreen />
      </OperatorShell>
    </OperatorSessionProvider>,
  );
}

const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) });

describe('OrganisationsScreen', () => {
  beforeEach(() => {
    resetRouter();
    window.history.pushState({}, '', '/operator/');
  });

  it('without an operator session goes to the operator sign-in', async () => {
    setOperatorCsrfToken(undefined);
    renderConsole();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/operator/login'));
  });

  it('lists the organisations with status, plan, counts and owner, and searches', async () => {
    seedOperatorSession();
    const { container } = renderConsole();
    expect(await screen.findByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
    expect(screen.getByTestId('operator-identity')).toHaveTextContent(MOCK_OPERATOR.displayName);
    await screen.findByText('Initech Labs');
    expect(within(row('Initech Labs')).getByText('Invitation pending')).toBeVisible();
    expect(within(row('Initech Labs')).getByText('Beta')).toBeVisible();
    expect(within(row('Globex Clinics')).getByText('Suspended')).toBeVisible();
    expect(within(row('Acme Schools')).getByText('212')).toBeVisible();
    // M4-TOPS-03: the set-up guide and the activation dates (timestamps only)
    expect(screen.getByTestId('activation-initech-labs')).toHaveTextContent(
      'Set-up: in progressNo activity yet',
    );
    const acme = screen.getByTestId('activation-acme-schools');
    expect(acme).toHaveTextContent('Set-up: not offered');
    expect(acme).toHaveTextContent(/First asset .*100 assets .*First labels /);
    expect(screen.getByTestId('activation-globex-clinics')).toHaveTextContent('Set-up: finished');
    // only a pending invitation of an active organisation can be resent
    expect(
      screen.getByRole('button', { name: 'Resend invitation for Initech Labs' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Resend invitation for Acme Schools' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reactivate Globex Clinics' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Audit log of Acme Schools' })).toHaveAttribute(
      'href',
      expect.stringContaining('/operator/audit?organisation='),
    );
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search organisations' }), 'globex');
    await waitFor(() => expect(screen.queryByText('Initech Labs')).toBeNull());
    expect(screen.getByText('Globex Clinics')).toBeVisible();
  });

  it('creates an organisation; a taken slug is shown on the slug field', async () => {
    seedOperatorSession();
    renderConsole();
    await screen.findByText('Initech Labs');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'New organisation' }));
    const dialog = await screen.findByRole('dialog', { name: 'New organisation' });
    expect(within(dialog).getByLabelText(/^Base currency/)).toHaveValue('USD');

    // client-side checks first
    await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    expect(await within(dialog).findByText('Enter the organisation name.')).toBeVisible();
    expect(within(dialog).getByLabelText(/^Organisation name/)).toHaveFocus();

    await user.type(within(dialog).getByLabelText(/^Organisation name/), 'Acme Again');
    await user.type(within(dialog).getByLabelText(/^Owner email/), 'owner@acme-again.example');
    await user.type(within(dialog).getByLabelText(/^Slug/), 'acme-schools');
    await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    expect(
      await within(dialog).findByText('This slug is already used by another organisation.'),
    ).toBeVisible();
    expect(within(dialog).getByLabelText(/^Slug/)).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText(/^Slug/)).toHaveFocus();

    await user.clear(within(dialog).getByLabelText(/^Slug/));
    await user.type(within(dialog).getByLabelText(/^Slug/), 'acme-again');
    await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Acme Again')).toBeVisible();
    expect(within(row('Acme Again')).getByText('Invitation pending')).toBeVisible();
    expect(
      await screen.findByText('Organisation "Acme Again" created. The owner has been invited.'),
    ).toBeVisible();
  });

  it('suspends after a confirmation that explains what it means, with the reason logged', async () => {
    seedOperatorSession();
    renderConsole();
    await screen.findByText('Acme Schools');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Suspend Acme Schools' }));
    const dialog = await screen.findByRole('dialog', { name: 'Suspend Acme Schools?' });
    expect(dialog).toHaveTextContent('Nobody in a suspended organisation can sign in');
    expect(dialog).toHaveTextContent('Its data is kept');
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Unpaid invoice');
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('Acme Schools')).getByText('Suspended')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reactivate Acme Schools' })).toBeVisible();
    expect(operatorState().audit[0]).toMatchObject({
      action: 'operator.organisation.suspend',
      detail: { reason: 'Unpaid invoice' },
    });
  });

  it('resends a pending invitation with a confirmation toast', async () => {
    seedOperatorSession();
    renderConsole();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Resend invitation for Initech Labs' }),
    );
    expect(
      await screen.findByText('Invitation sent again to peter@initech.example.'),
    ).toBeVisible();
  });
});
