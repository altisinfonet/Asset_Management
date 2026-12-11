import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_ORGANISATIONS, MOCK_SUPPORT_SESSION, mutateOperator } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OperatorAuditScreen } from './audit-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function seed(extraEvents = 0) {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
    for (let i = 0; i < extraEvents; i += 1) {
      state.audit.unshift({
        id: `0190a6b2-0000-7000-8000-0000000d${String(i).padStart(4, '0')}`,
        at: new Date(Date.now() - (extraEvents - i) * 1000).toISOString(),
        operator_id: null,
        operator_email: `try${i}@example.org`,
        action: 'operator.login',
        outcome: 'failed',
        organisation_id: null,
        organisation_name: null,
        ip: '198.51.100.7',
        user_agent: null,
        request_id: null,
        detail: { reason: 'invalid-credentials' },
        group: null,
      });
    }
  });
  setOperatorCsrfToken(undefined);
}

const renderAudit = (url = '/operator/audit/') => {
  window.history.pushState({}, '', url);
  return renderApp(
    <OperatorSessionProvider>
      <OperatorAuditScreen />
    </OperatorSessionProvider>,
  );
};

const table = () => screen.getByRole('region', { name: 'Operator audit log' });
const rowWith = (text: string | RegExp) =>
  within(table())
    .getAllByRole('row')
    .find((r) =>
      typeof text === 'string' ? r.textContent?.includes(text) : text.test(r.textContent ?? ''),
    );

describe('OperatorAuditScreen', () => {
  beforeEach(() => resetRouter());

  it('shows every entry in plain words, a support session in one line, and loads more', async () => {
    seed(30);
    const { container } = renderAudit();
    expect(await screen.findByText('try29@example.org')).toBeVisible();
    expect(within(table()).getAllByText('Sign-in failed').length).toBeGreaterThan(0);
    // no raw codes on the first page
    expect(within(table()).queryByText(/^operator\./)).toBeNull();
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    // the support session's 20 requests are one line
    const group = await screen.findByTestId('op-audit-group');
    expect(group).toHaveTextContent(
      /^Support session by operator@assettracker\.test for Acme Schools: 20 requests, .+–.+$/,
    );
    expect(screen.getAllByTestId('op-audit-group')).toHaveLength(1);
    expect(rowWith(/Support session by/)).toHaveTextContent('1 refused');
    expect(screen.getByText('Started support session')).toBeVisible();
    expect(screen.getByText('Support session ended')).toBeVisible();
    expect(screen.getByText('Changed plan')).toBeVisible();
    expect(screen.getByText('Suspended organisation')).toBeVisible();
    expect(screen.getByText('Contract ends soon: reminder sent')).toBeVisible();
  });

  it('opens a support session into its requests, in words', async () => {
    seed();
    const { container } = renderAudit();
    const user = userEvent.setup();
    await screen.findByTestId('op-audit-group');
    const toggle = screen.getByRole('button', { name: 'Show the requests' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(await screen.findAllByText('Support viewed assets')).not.toHaveLength(0);
    expect(screen.getByText('Support was refused (read-only)')).toBeVisible();
    expect(screen.getAllByText('Support viewed the session')).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Hide the requests' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // 1 group + 20 requests + the other entries
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Hide the requests' }));
    await waitFor(() => expect(screen.queryByText('Support was refused (read-only)')).toBeNull());
  });

  it('opens a plan change in the drawer with before and after (accessible)', async () => {
    seed();
    renderAudit();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Details: Changed plan/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Changed plan' });
    expect(within(drawer).getByText('operator.organisation.plan_set')).toBeVisible();
    expect(within(drawer).getByText('Globex Clinics')).toBeVisible();
    expect(within(drawer).getByText('req-mock-004')).toBeVisible();
    expect(within(drawer).getByText(/Chrome\/131/)).toBeVisible();
    const diff = within(drawer).getByTestId('op-audit-diff');
    const plan = within(diff).getByRole('row', { name: /^Plan/ });
    // in words, not codes
    expect(plan).toHaveTextContent('Starter');
    expect(plan).toHaveTextContent('Pro');
    expect(within(diff).getByRole('row', { name: /^Payment/ })).toHaveTextContent(
      'Card (self-service)',
    );
    expect(within(diff).getByRole('row', { name: /^Add-ons/ })).toHaveTextContent(
      'SAML single sign-on add-on',
    );
    expect(within(diff).getByRole('row', { name: /^Note/ })).toHaveTextContent('PO 2026-118');
    await expectNoA11yViolations(drawer);
  });

  it('shows a support request and hides a secret in the drawer, and filters to its session', async () => {
    seed();
    mutateOperator((state) => {
      const request = state.audit.find((e) => e.action === 'operator.support.request')!;
      request.detail = { ...request.detail, api_token: 'should-never-show' };
    });
    renderAudit('/operator/audit/?group=off&action=operator.support.request');
    const user = userEvent.setup();
    const first = (await screen.findAllByRole('button', { name: /^Details: Support viewed/ }))[0]!;
    await user.click(first);
    const drawer = await screen.findByRole('dialog');
    const details = within(drawer).getByTestId('op-audit-details');
    expect(details).toHaveTextContent('Method');
    expect(details).toHaveTextContent('GET');
    expect(details).toHaveTextContent('Path');
    expect(details).toHaveTextContent(MOCK_SUPPORT_SESSION);
    expect(within(drawer).getByTestId('op-audit-hidden')).toHaveTextContent('Hidden');
    expect(drawer).not.toHaveTextContent('should-never-show');
    await expectNoA11yViolations(drawer);
    await user.click(within(drawer).getByRole('button', { name: 'Show this support session' }));
    expect(await screen.findByTestId('op-audit-session-chip')).toHaveTextContent(
      `Support session ${MOCK_SUPPORT_SESSION.slice(0, 8)}`,
    );
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith(
        `/operator/audit?action=operator.support.request&session=${MOCK_SUPPORT_SESSION}&group=off`,
        { scroll: false },
      ),
    );
  });

  it('filters by outcome and keeps the filters in the address', async () => {
    seed();
    renderAudit();
    const user = userEvent.setup();
    await screen.findByTestId('op-audit-group');
    await user.click(screen.getByRole('combobox', { name: 'Outcome' }));
    await user.click(await screen.findByRole('option', { name: 'Failed' }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith('/operator/audit?outcome=failed', {
        scroll: false,
      }),
    );
    // the failed sign-in and the session's refused request (as a group of one)
    expect(await screen.findByText('Sign-in failed')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('Changed plan')).toBeNull());
    expect(screen.getByTestId('op-audit-group')).toHaveTextContent('1 request,');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Changed plan')).toBeVisible();
  });

  it('offers the actions in groups', async () => {
    seed();
    renderAudit();
    const user = userEvent.setup();
    await screen.findByTestId('op-audit-group');
    await user.click(screen.getByRole('combobox', { name: 'Action' }));
    const listbox = await screen.findByRole('listbox');
    for (const heading of [
      'Sign-in',
      'Organisations',
      'Plans and billing',
      'Support',
      'Data retention',
    ]) {
      expect(within(listbox).getByText(heading)).toBeVisible();
    }
    await user.click(within(listbox).getByRole('option', { name: 'Suspended organisation' }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith(
        '/operator/audit?action=operator.organisation.suspend',
        { scroll: false },
      ),
    );
    await waitFor(() => expect(screen.queryByTestId('op-audit-group')).toBeNull());
    expect(screen.getByText('Suspended organisation', { selector: 'td span' })).toBeVisible();
  });

  it('narrows the log to one organisation from ?organisation= (the link on its row)', async () => {
    seed();
    renderAudit(`/operator/audit/?organisation=${MOCK_ORGANISATIONS.globex}`);
    expect(await screen.findByText('Suspended organisation')).toBeVisible();
    expect(screen.getByText('Changed plan')).toBeVisible();
    expect(screen.queryByText('Created organisation')).toBeNull();
    expect(screen.queryByTestId('op-audit-group')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Organisation' })).toHaveValue('Globex Clinics');
  });

  it('exports the filtered list as CSV', async () => {
    seed();
    const created: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob);
      return 'blob:mock';
    });
    URL.revokeObjectURL = vi.fn();
    renderAudit('/operator/audit/?outcome=failed');
    const user = userEvent.setup();
    await screen.findByText('Sign-in failed');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(created).toHaveLength(1));
    const text = await created[0]!.text();
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toMatch(/^Time \(UTC\),Operator,/);
    expect(lines).toHaveLength(3); // the failed sign-in and the refused request
    expect(text).toContain('support-read-only');
  });
});
