import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { usageParamsFromView, usageViewFromParams } from '@/lib/operator/usage';
import { OperatorSessionProvider } from '@/lib/operator/session';
import {
  MOCK_ORGANISATIONS,
  mutateOperator,
  operatorState,
  resetOperatorState,
} from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OperatorUsageScreen } from './usage-screen';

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

const renderScreen = (url = '/operator/usage/') => {
  window.history.pushState({}, '', url);
  return renderApp(
    <OperatorSessionProvider>
      <OperatorUsageScreen />
    </OperatorSessionProvider>,
  );
};

const top = () => screen.getByRole('region', { name: 'Busiest organisations' });
const names = () =>
  within(top())
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]!.textContent);

describe('OperatorUsageScreen (M6-TOPS-03, ED-96)', () => {
  beforeEach(() => {
    resetOperatorState();
    resetRouter();
    signIn();
  });

  it('keeps the view in the address and drops unknown values', () => {
    const view = usageViewFromParams(new URLSearchParams('window=7d&by=errors&range=nope'));
    expect(view).toEqual({ organisation: '', range: '7d', window: '7d', by: 'errors' });
    expect(usageParamsFromView(view).toString()).toBe('window=7d&by=errors');
    const org = usageViewFromParams(
      new URLSearchParams(`organisation=${MOCK_ORGANISATIONS.acme}&range=90d`),
    );
    expect(usageParamsFromView(org).toString()).toBe(
      `organisation=${MOCK_ORGANISATIONS.acme}&range=90d`,
    );
    expect(usageViewFromParams(new URLSearchParams('organisation=x')).organisation).toBe('');
  });

  it('ranks the busy organisations (idle ones left out) and re-ranks by server errors', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(names().length).toBe(4));
    expect(names()[0]).toBe('Acme Schools');
    expect(names()).not.toContain('Initech Labs');
    expect(names()).not.toContain('Vandelay Imports');
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Rank by' }));
    await user.click(await screen.findByRole('option', { name: 'Server errors' }));
    await waitFor(() => expect(names()[0]).toBe('Globex Clinics'));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith('/operator/usage?by=errors', {
        scroll: false,
      }),
    );
    // the name links to the organisation's usage
    expect(within(top()).getByRole('link', { name: 'Usage of Globex Clinics' })).toHaveAttribute(
      'href',
      `/operator/usage?organisation=${MOCK_ORGANISATIONS.globex}`,
    );
  });

  it("shows an organisation's usage: totals, charts with a table, routes, jobs; the view is audited", async () => {
    const { container } = renderScreen(
      `/operator/usage/?organisation=${MOCK_ORGANISATIONS.globex}&range=24h`,
    );
    expect(await screen.findByRole('heading', { name: 'Globex Clinics', level: 1 })).toBeVisible();
    expect(screen.getByTestId('usage-requests')).toHaveTextContent(/\d/);
    expect(screen.getByTestId('usage-errors-5xx')).toHaveTextContent(/of requests/);
    expect(screen.getAllByText('By hour (UTC)', { exact: false })).toHaveLength(3);
    expect(screen.getByRole('region', { name: 'Slowest routes' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Background jobs' })).toBeVisible();
    const audit = operatorState().audit.find(
      (e) => e.action === 'operator.organisation.usage_viewed',
    );
    expect(audit?.organisation_id).toBe(MOCK_ORGANISATIONS.globex);
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByTestId('usage-chart-requests-toggle'));
    const table = screen.getByTestId('usage-chart-requests-table');
    // a header row and 24 hours
    expect(within(table).getAllByRole('row')).toHaveLength(25);

    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(await screen.findByRole('option', { name: 'Last 90 days' }));
    await waitFor(() =>
      expect(screen.getAllByText('By day (UTC)', { exact: false })).toHaveLength(3),
    );
  });

  it('says so when the organisation does not exist', async () => {
    renderScreen('/operator/usage/?organisation=0190a6b2-0000-7000-8000-00000000ffff');
    expect(await screen.findByText('This organisation does not exist.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'All organisations' })).toBeVisible();
  });
});
