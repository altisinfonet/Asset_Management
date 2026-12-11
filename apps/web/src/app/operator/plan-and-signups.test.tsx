import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OperatorShell } from '@/components/operator/operator-shell';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_ORGANISATIONS, mutateOperator, operatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OrganisationsScreen } from './organisations-screen';
import { SignupsScreen } from './signups/signups-screen';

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

function renderConsole(screenElement: React.ReactElement) {
  return renderApp(
    <OperatorSessionProvider>
      <OperatorShell>{screenElement}</OperatorShell>
    </OperatorSessionProvider>,
  );
}

/** The Plan dialog opens from the row's Actions menu (founder 2026-12-11). */
async function openPlan(name: string) {
  await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Plan...' }));
}

describe('operator console: the Plan action (ED-77)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.history.pushState({}, '', '/operator/');
  });

  it('sets an invoiced Pro plan with an override, SAML and a contract; audited', async () => {
    seedOperatorSession();
    renderConsole(<OrganisationsScreen />);
    await screen.findByText('Initech Labs');
    await openPlan('Initech Labs');
    const dialog = await screen.findByRole('dialog', { name: 'Plan of Initech Labs' });
    expect(await within(dialog).findByTestId('plan-effective')).toHaveTextContent(
      'Now in force: Free, up to 250 active assets',
    );
    // no Razorpay subscription (ED-79): no such section
    expect(within(dialog).queryByTestId('operator-plan-subscription')).toBeNull();
    await expectNoA11yViolations(dialog);
    const user = userEvent.setup();
    await user.click(within(dialog).getByRole('combobox', { name: /^Plan/ }));
    await user.click(await screen.findByRole('option', { name: 'Pro' }));
    await user.click(within(dialog).getByRole('combobox', { name: /^How it is paid/ }));
    await user.click(await screen.findByRole('option', { name: 'Invoiced by us' }));
    await user.type(within(dialog).getByLabelText(/^Active-asset limit/), '4000');
    await user.click(within(dialog).getByRole('checkbox', { name: /SAML/ }));
    await user.type(within(dialog).getByLabelText(/^Contract end/), '2027-12-31');
    await user.type(within(dialog).getByLabelText(/^Note/), 'PO 2026-118');
    await user.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText('Plan of Initech Labs saved.')).toBeVisible();
    expect(within(dialog).getByTestId('plan-effective')).toHaveTextContent(
      'Now in force: Pro, up to 4,000 active assets',
    );
    const saved = operatorState().plans?.[MOCK_ORGANISATIONS.initech];
    expect(saved).toMatchObject({
      plan_key: 'pro',
      payment: 'invoiced',
      asset_limit: 4000,
      addons: ['saml'],
      contract_end: '2027-12-31',
      note: 'PO 2026-118',
    });
    expect(operatorState().audit[0]?.action).toBe('operator.organisation.plan_set');
    await waitFor(() =>
      expect(screen.getByTestId('plan-initech-labs')).toHaveTextContent(/Pro.*Invoiced by us/),
    );
  });

  it('ED-81: shows the storage used and the retention, and sets storage and retention overrides', async () => {
    seedOperatorSession();
    renderConsole(<OrganisationsScreen />);
    await screen.findByText('Acme Schools');
    await openPlan('Acme Schools');
    const dialog = await screen.findByRole('dialog', { name: 'Plan of Acme Schools' });
    expect(await within(dialog).findByTestId('plan-usage')).toHaveTextContent(
      'Files: 7.4 GB of 50 GB. Audit log kept up to 36 months.',
    );
    const user = userEvent.setup();
    await user.type(within(dialog).getByLabelText(/^Storage for files/), '75');
    await user.type(within(dialog).getByLabelText(/^Longest audit retention/), '84');
    await user.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText('Plan of Acme Schools saved.')).toBeVisible();
    await waitFor(() =>
      expect(operatorState().plans?.[MOCK_ORGANISATIONS.acme]).toMatchObject({
        storage_limit_bytes: 75 * 1024 ** 3,
        audit_retention_months: 84,
      }),
    );
    expect(within(dialog).getByTestId('plan-usage')).toHaveTextContent('Files: 7.4 GB of 75 GB.');
    await user.clear(within(dialog).getByLabelText(/^Storage for files/));
    await user.type(within(dialog).getByLabelText(/^Storage for files/), 'lots');
    await user.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    expect(
      await within(dialog).findByText('Enter a number of GB (up to 102,400), or leave it blank.'),
    ).toBeVisible();
  });

  it('a bad number is refused at the field', async () => {
    seedOperatorSession();
    renderConsole(<OrganisationsScreen />);
    await screen.findByText('Initech Labs');
    await openPlan('Initech Labs');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByTestId('plan-effective');
    await userEvent.type(within(dialog).getByLabelText(/^User limit/), 'ten');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    expect(
      await within(dialog).findByText('Enter a whole number, or leave it blank.'),
    ).toBeVisible();
  });

  it('shows the Razorpay subscription read-only, and saving keeps it (ED-79)', async () => {
    seedOperatorSession();
    renderConsole(<OrganisationsScreen />);
    await screen.findByText('Acme Schools');
    await openPlan('Acme Schools');
    const dialog = await screen.findByRole('dialog', { name: 'Plan of Acme Schools' });
    const facts = await within(dialog).findByTestId('operator-plan-subscription');
    expect(within(facts).getByText('sub_EXAMPLEonly0001')).toBeVisible();
    expect(within(facts).getByText('active')).toBeVisible();
    expect(within(facts).getByText('Pro, monthly')).toBeVisible();
    expect(within(facts).getByText('No')).toBeVisible();
    expect(within(facts).getByText('Change or refund it on the Razorpay dashboard.')).toBeVisible();
    // nothing of it is a form field
    expect(within(facts).queryByRole('textbox')).toBeNull();
    await expectNoA11yViolations(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save plan' }));
    await waitFor(() =>
      expect(operatorState().plans?.[MOCK_ORGANISATIONS.acme]?.subscription?.subscription_id).toBe(
        'sub_EXAMPLEonly0001',
      ),
    );
  });
});

describe('operator console: waiting sign-ups and the funnel (ED-78)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.history.pushState({}, '', '/operator/signups/');
  });

  it('lists who waits, approves a second Free organisation, and shows the funnel', async () => {
    seedOperatorSession();
    const { container } = renderConsole(<SignupsScreen />);
    expect(await screen.findByText('ana.silva@example.org')).toBeVisible();
    expect(screen.getByText('Hillside Primary')).toBeVisible();
    expect(within(screen.getByTestId('signup-funnel')).getByText('Sign-ups started')).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Approve second Free organisation for ana.silva@example.org',
      }),
    );
    expect(
      await screen.findByText(
        'Approved for ana.silva@example.org. They got a link to finish by email.',
      ),
    ).toBeVisible();
    expect(await screen.findByText('Nobody is waiting')).toBeVisible();
    expect(operatorState().audit[0]?.action).toBe('operator.signup.free_approved');
  });

  it('approves an email in advance, after checking it', async () => {
    seedOperatorSession();
    renderConsole(<SignupsScreen />);
    await screen.findByText('ana.silva@example.org');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Email/), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeVisible();
    await user.clear(screen.getByLabelText(/^Email/));
    await user.type(screen.getByLabelText(/^Email/), 'it-contractor@example.org');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Approved for it-contractor@example.org.')).toBeVisible();
  });

  it('ED-81: paid but unfinished sign-ups, refunds to do first, Mark refunded', async () => {
    seedOperatorSession();
    const { container } = renderConsole(<SignupsScreen />);
    const section = await screen.findByTestId('signup-unfinished');
    expect(await within(section).findByText('sub_EXAMPLEonly0091')).toBeVisible();
    expect(within(section).getByText('Refund to do')).toBeVisible();
    expect(within(section).getByText(/^Waiting until /)).toBeVisible();
    expect(within(section).getByText('Cancelled and refunded')).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.click(
      within(section).getByRole('button', { name: 'Mark refunded: sub_EXAMPLEonly0091' }),
    );
    expect(await screen.findByText('sub_EXAMPLEonly0091 marked as refunded.')).toBeVisible();
    expect(within(section).queryByText('Refund to do')).toBeNull();
    expect(operatorState().audit[0]?.action).toBe('operator.billing.unfinished_signup_resolved');
  });
});
