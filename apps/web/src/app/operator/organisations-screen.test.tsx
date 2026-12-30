import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OperatorShell } from '@/components/operator/operator-shell';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState } from '@/mocks/operator-state';
import { server } from '@/mocks/server';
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

/** Opens the row's one Actions menu (founder 2026-12-11) and returns its menu items' names. */
async function openActions(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  const menu = await screen.findByRole('menu');
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent);
}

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
    expect(within(row('Initech Labs')).getByText('Free')).toBeVisible();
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
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search organisations' }), 'globex');
    await waitFor(() => expect(screen.queryByText('Initech Labs')).toBeNull());
    expect(screen.getByText('Globex Clinics')).toBeVisible();
  });

  it('marks the sales demo organisation and offers Reset demo data only there (ED-110)', async () => {
    seedOperatorSession();
    renderConsole();
    await screen.findByText('Initech Labs');
    expect(screen.getByTestId('demo-axemtra-sales-demo')).toHaveTextContent('Demo');
    expect(screen.getAllByTestId(/^demo-/)).toHaveLength(1);
    const user = userEvent.setup();
    expect(await openActions(user, 'Initech Labs')).not.toContain('Reset demo data');
    await user.keyboard('{Escape}');
    expect(await openActions(user, 'Axemtra Sales Demo')).toContain('Reset demo data');
    await user.click(screen.getByRole('menuitem', { name: 'Reset demo data' }));
    expect(await screen.findByRole('dialog', { name: 'Reset demo data' })).toBeVisible();
  });

  it('loads the list again when a demo data reset is done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let lists = 0;
    const count = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname.endsWith('/v1/operator/organisations')) lists += 1;
    };
    server.events.on('request:start', count);
    try {
      seedOperatorSession();
      renderConsole();
      await screen.findByText('Initech Labs');
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await openActions(user, 'Axemtra Sales Demo');
      await user.click(screen.getByRole('menuitem', { name: 'Reset demo data' }));
      const button = await screen.findByRole('button', { name: 'Reset demo data' });
      await waitFor(() => expect(button).toBeEnabled());
      const before = lists;
      await user.click(button);
      await screen.findByText('Resetting…');
      expect(lists).toBe(before);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      await act(() => vi.advanceTimersByTimeAsync(2000));
      await screen.findByText('Done: demo data reset');
      await waitFor(() => expect(lists).toBe(before + 1));
    } finally {
      server.events.removeListener('request:start', count);
      vi.useRealTimers();
    }
  });

  it('has one Actions menu per row: Plan, Audit log, Suspend or Reactivate, Resend only while invited', async () => {
    seedOperatorSession();
    const { container } = renderConsole();
    await screen.findByText('Initech Labs');
    const user = userEvent.setup();
    // one row-actions button per row, none of the former separate buttons
    expect(
      within(row('Acme Schools')).getAllByRole('button', { name: /^Actions for / }),
    ).toHaveLength(1);
    expect(within(row('Acme Schools')).queryByRole('button', { name: /Suspend|Plan/ })).toBeNull();
    expect(within(row('Acme Schools')).queryByRole('link', { name: /Audit log/ })).toBeNull();

    // an active organisation whose owner accepted: no Resend
    expect(await openActions(user, 'Acme Schools')).toEqual([
      'Plan...',
      'Payments...',
      'Audit log',
      'Usage',
      'Suspend...',
      'Cancel organisation...',
      'Legal hold...',
    ]);
    expect(screen.getByRole('menuitem', { name: 'Audit log' })).toHaveAttribute(
      'href',
      expect.stringContaining('/operator/audit?organisation='),
    );
    // M6-TOPS-03: the organisation's usage
    expect(screen.getByRole('menuitem', { name: 'Usage' })).toHaveAttribute(
      'href',
      expect.stringContaining('/operator/usage?organisation='),
    );
    expect(screen.getByRole('separator')).toBeInTheDocument();
    await expectNoA11yViolations(container.ownerDocument.body);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // focus goes back to the trigger
    expect(screen.getByRole('button', { name: 'Actions for Acme Schools' })).toHaveFocus();

    // the owner is still invited: Resend first
    expect(await openActions(user, 'Initech Labs')).toEqual([
      'Resend invitation',
      'Plan...',
      'Payments...',
      'Audit log',
      'Usage',
      'Suspend...',
      'Cancel organisation...',
      'Legal hold...',
    ]);
    await user.keyboard('{Escape}');

    // a suspended organisation: Reactivate, and no Resend
    expect(await openActions(user, 'Globex Clinics')).toEqual([
      'Plan...',
      'Payments...',
      'Audit log',
      'Usage',
      'Reactivate...',
      'Cancel organisation...',
      'Legal hold...',
    ]);
    await user.keyboard('{Escape}');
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
    await openActions(user, 'Acme Schools');
    await user.click(screen.getByRole('menuitem', { name: 'Suspend...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Suspend Acme Schools?' });
    expect(dialog).toHaveTextContent('Nobody in a suspended organisation can sign in');
    expect(dialog).toHaveTextContent('Its data is kept');
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Unpaid invoice');
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('Acme Schools')).getByText('Suspended')).toBeVisible();
    await openActions(user, 'Acme Schools');
    expect(screen.getByRole('menuitem', { name: 'Reactivate...' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(operatorState().audit[0]).toMatchObject({
      action: 'operator.organisation.suspend',
      detail: { reason: 'Unpaid invoice' },
    });
  });

  // M6-TOPS-02 (ED-94): cancel with a required reason and the days, undo, the legal hold
  it('cancels an organisation, shows the deletion day, undoes it, and puts it on legal hold', async () => {
    seedOperatorSession();
    const { container } = renderConsole();
    await screen.findByText('Acme Schools');
    const user = userEvent.setup();
    await openActions(user, 'Acme Schools');
    await user.click(screen.getByRole('menuitem', { name: 'Cancel organisation...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Acme Schools?' });
    expect(dialog).toHaveTextContent('deleted for good');
    await expectNoA11yViolations(container.ownerDocument.body);
    // the reason is required, the days between 30 and 365
    await user.click(within(dialog).getByRole('button', { name: 'Cancel organisation' }));
    expect(await within(dialog).findByText('Enter a reason.')).toBeVisible();
    expect(within(dialog).getByLabelText(/^Reason/)).toHaveFocus();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Customer closed the account');
    await user.type(within(dialog).getByLabelText(/^Days until deletion/), '29');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel organisation' }));
    expect(
      await within(dialog).findByText('Enter a number of days between 30 and 365.'),
    ).toBeVisible();
    await user.clear(within(dialog).getByLabelText(/^Days until deletion/));
    await user.type(within(dialog).getByLabelText(/^Days until deletion/), '45');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel organisation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('Acme Schools')).getByText('Suspended')).toBeVisible();
    expect(screen.getByTestId('cancelled-acme-schools')).toHaveTextContent(
      /^Cancelled: deleted on /,
    );
    expect(operatorState().audit[0]).toMatchObject({
      action: 'operator.organisation.cancel',
      detail: { reason: 'Customer closed the account', retention_days: 45 },
    });

    // cancelled: no Reactivate, Undo cancel instead
    expect(await openActions(user, 'Acme Schools')).toEqual([
      'Plan...',
      'Payments...',
      'Audit log',
      'Usage',
      'Undo cancel...',
      'Legal hold...',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Legal hold...' }));
    const hold = await screen.findByRole('dialog', { name: 'Put Acme Schools on legal hold?' });
    await user.type(within(hold).getByLabelText(/^Reason/), 'Litigation');
    await user.click(within(hold).getByRole('button', { name: 'Put on legal hold' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('legal-hold-acme-schools')).toHaveTextContent('Legal hold');
    expect(screen.getByTestId('cancelled-acme-schools')).toHaveTextContent(
      'Cancelled: not deleted while on legal hold',
    );

    await openActions(user, 'Acme Schools');
    await user.click(screen.getByRole('menuitem', { name: 'Undo cancel...' }));
    const undo = await screen.findByRole('dialog', {
      name: 'Undo the cancellation of Acme Schools?',
    });
    await user.click(within(undo).getByRole('button', { name: 'Undo cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('status-acme-schools')).toHaveTextContent('Active');
    expect(screen.queryByTestId('cancelled-acme-schools')).toBeNull();
    expect(operatorState().audit[0]).toMatchObject({
      action: 'operator.organisation.cancel_undone',
    });
  });

  it('resends a pending invitation with a confirmation toast', async () => {
    seedOperatorSession();
    renderConsole();
    const user = userEvent.setup();
    await screen.findByText('Initech Labs');
    await openActions(user, 'Initech Labs');
    await user.click(screen.getByRole('menuitem', { name: 'Resend invitation' }));
    expect(
      await screen.findByText('Invitation sent again to peter@initech.example.'),
    ).toBeVisible();
  });
});
