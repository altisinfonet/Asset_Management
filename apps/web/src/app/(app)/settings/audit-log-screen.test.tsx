import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_LICENSE_IDS } from '@/mocks/license-handlers';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AuditLogScreen } from './audit-log-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const open = (query = '') =>
  window.history.pushState({}, '', `/settings/audit-log${query ? `?${query}` : ''}`);
/** The address the page last wrote (it replaces, so Back leaves the page). */
const lastAddress = () => {
  const calls = router.replace.mock.calls;
  return new URLSearchParams(String(calls[calls.length - 1]?.[0] ?? '').split('?')[1] ?? '');
};
const table = () => screen.getByRole('region', { name: 'Audit log entries' });

describe('AuditLogScreen', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
    open();
  });

  it('lists the entries newest first with who, action and record, with no axe violations', async () => {
    const { container } = renderApp(<AuditLogScreen />);
    expect(await within(table()).findAllByText('audit_log.purged')).toHaveLength(1);
    expect(within(table()).getAllByText('System').length).toBeGreaterThan(0);
    expect(screen.getByTestId('audit-range')).toHaveTextContent('Entries 1 to 25');
    expect(screen.getByTestId('audit-retention-text')).toHaveTextContent(
      'Entries are kept as long as your plan allows (36 months).',
    );
    await expectNoA11yViolations(container);
  });

  it('has the phone cards too: action and record first, who and when after, no raw code; a tap opens the drawer', async () => {
    const user = userEvent.setup();
    renderApp(<AuditLogScreen />);
    const cards = await screen.findByTestId('audit-cards');
    expect(cards).toHaveClass('md:hidden');
    expect(within(cards).queryByText('license.updated')).not.toBeInTheDocument();
    const card = within(cards).getAllByRole('button', { name: /^Licence updated/ })[0]!;
    expect(card).toHaveTextContent(/Licence: .*·/);
    await user.click(card);
    expect(await screen.findByTestId('audit-diff')).toBeInTheDocument();
  });

  it('opens an entry with its changes, hides the licence key and links to the licence', async () => {
    const user = userEvent.setup();
    renderApp(<AuditLogScreen />);
    await user.click(await within(table()).findByText('license.updated'));
    const drawer = await screen.findByTestId('audit-drawer');
    const diff = within(drawer).getByTestId('audit-diff');
    expect(within(diff).getByText('seats')).toBeInTheDocument();
    expect(within(diff).getByText('12')).toBeInTheDocument();
    expect(within(diff).getAllByTestId('audit-hidden')).toHaveLength(2);
    expect(drawer).not.toHaveTextContent('MOCK-SECRET-KEY');
    expect(within(drawer).getByTestId('audit-record-link')).toHaveAttribute(
      'href',
      `/licenses/view?id=${MOCK_LICENSE_IDS.office}`,
    );

    // "Show all changes to this record" filters the log to the licence
    await user.click(
      within(drawer).getByRole('button', { name: 'Show all changes to this record' }),
    );
    await waitFor(() => expect(lastAddress().get('entity_id')).toBe(MOCK_LICENSE_IDS.office));
    expect(lastAddress().get('entity_type')).toBe('license');
    expect(await screen.findByTestId('audit-record-chip')).toHaveTextContent('Record:');
    await waitFor(() =>
      expect(screen.getByTestId('audit-range')).toHaveTextContent('Entries 1 to 1'),
    );
  });

  it('reads its filters from the address and clears them', async () => {
    const user = userEvent.setup();
    open('actor_type=system');
    renderApp(<AuditLogScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('audit-range')).toHaveTextContent('Entries 1 to 1'),
    );
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastAddress().toString()).toBe(''));
    await waitFor(() =>
      expect(screen.getByTestId('audit-range')).toHaveTextContent('Entries 1 to 25'),
    );
  });

  it('shows the retention read-only to an auditor', async () => {
    seedSession(MOCK_ACCOUNTS.auditor);
    renderApp(<AuditLogScreen />);
    expect(await screen.findByText('Only an Administrator can change this.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Keep entries for' })).not.toBeInTheDocument();
  });

  it('ED-81: the plan sets the longest retention; longer choices name the plan; a reduction is announced', async () => {
    window.localStorage.setItem(
      'at-mock-plan',
      JSON.stringify({ plan: { key: 'free', auditPending: true } }),
    );
    const { container } = renderApp(<AuditLogScreen />);
    expect(await screen.findByTestId('audit-retention-plan')).toHaveTextContent(
      'Your Free plan keeps the audit log for at most 1 month.',
    );
    expect(screen.getByTestId('audit-retention-pending')).toHaveTextContent(
      /^From .+ your plan keeps the audit log for 1 month; older entries are then deleted\./,
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Keep entries for' }));
    const longer = await screen.findByRole('option', { name: '12 months (available on Starter)' });
    expect(longer).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: '36 months (available on Pro)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('option', { name: '1 month (the longest)' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expectNoA11yViolations(container);
  });
});
