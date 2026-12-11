import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import {
  supportRequestsParamsFromView,
  supportRequestsQuery,
  supportRequestsViewFromParams,
} from '@/lib/operator/support-requests';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { routes } from '@/lib/routes';
import { MOCK_ORGANISATIONS, mutateOperator, resetOperatorState } from '@/mocks/operator-state';
import { mockOperatorSupportRequests } from '@/mocks/operator-support-requests';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OperatorSupportRequestsScreen } from './support-requests-screen';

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

const renderScreen = (url = '/operator/support-requests/') => {
  window.history.pushState({}, '', url);
  return renderApp(
    <OperatorSessionProvider>
      <OperatorSupportRequestsScreen />
    </OperatorSessionProvider>,
  );
};

const table = () => screen.getByRole('region', { name: 'Support requests' });

describe('OperatorSupportRequestsScreen (ED-83)', () => {
  beforeEach(() => {
    resetOperatorState();
    resetRouter();
  });

  it('lists the newest messages with the organisation, the person and the subject; loads more', async () => {
    signIn();
    const all = mockOperatorSupportRequests();
    const { container } = renderScreen();
    expect(await within(table()).findByText(all[0]!.reference)).toBeVisible();
    const rows = within(table()).getAllByRole('row');
    // a header row and the first page of 25
    expect(rows).toHaveLength(26);
    const first = rows[1]!;
    expect(first).toHaveTextContent(all[0]!.organisation.name);
    expect(first).toHaveTextContent(all[0]!.person.email);
    // the organisation's name links to its row in Organisations
    expect(within(first).getByRole('link', { name: all[0]!.organisation.name })).toHaveAttribute(
      'href',
      routes.operatorOrganisations(all[0]!.organisation.slug),
    );
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await within(table()).findByText(all[29]!.reference)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('opens the whole message in a drawer, with the roles, the app and a reply link', async () => {
    signIn();
    const long = mockOperatorSupportRequests().find((r) => r.message.includes('\n'))!;
    renderScreen();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: `Read ${long.reference} from ${long.organisation.name}`,
      }),
    );
    const drawer = await screen.findByTestId('op-sr-drawer');
    expect(within(drawer).getByRole('heading', { name: long.reference })).toBeVisible();
    expect(within(drawer).getByTestId('op-sr-message').textContent).toBe(long.message);
    expect(within(drawer).getByText(long.person.roles || 'No role')).toBeVisible();
    expect(within(drawer).getByRole('link', { name: 'Reply by email' })).toHaveAttribute(
      'href',
      `mailto:${long.person.email}?subject=${encodeURIComponent(`[${long.reference}]`)}`,
    );
    await expectNoA11yViolations(drawer);

    // "Only this organisation" filters the list and goes to the address
    await user.click(within(drawer).getByRole('button', { name: 'Only this organisation' }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith(
        routes.operatorSupportRequests(long.organisation.id),
        { scroll: false },
      ),
    );
    await waitFor(() =>
      expect(
        within(table())
          .getAllByRole('row')
          .slice(1)
          .every((r) => r.textContent?.includes(long.organisation.name)),
      ).toBe(true),
    );
  });

  it('filters by subject and dates from the address; a range that ends before it starts is shown', async () => {
    signIn();
    const billing = mockOperatorSupportRequests().filter((r) => r.category === 'billing');
    renderScreen(
      `/operator/support-requests/?organisation=${MOCK_ORGANISATIONS.acme}&category=billing`,
    );
    await waitFor(() =>
      expect(within(table()).getAllByRole('row')).toHaveLength(
        billing.filter((r) => r.organisation.id === MOCK_ORGANISATIONS.acme).length + 1,
      ),
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Received from'), '2030-01-02');
    await user.type(screen.getByLabelText('Received to'), '2030-01-01');
    expect(await screen.findByText('The end date is before the start date.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith(routes.operatorSupportRequests(), {
        scroll: false,
      }),
    );
  });

  it('keeps the filters in the address; drops values that cannot be right', () => {
    const view = supportRequestsViewFromParams(
      new URLSearchParams(
        `organisation=${MOCK_ORGANISATIONS.globex}&category=billing&from=2026-12-01&to=nope`,
      ),
    );
    expect(view).toEqual({
      organisation: MOCK_ORGANISATIONS.globex,
      category: 'billing',
      from: '2026-12-01',
      to: '',
    });
    expect(supportRequestsParamsFromView(view).toString()).toBe(
      `organisation=${MOCK_ORGANISATIONS.globex}&category=billing&from=2026-12-01`,
    );
    expect(supportRequestsQuery(view)).toEqual({
      organisation_id: MOCK_ORGANISATIONS.globex,
      category: ['billing'],
      from: '2026-12-01',
    });
    expect(
      supportRequestsViewFromParams(new URLSearchParams('organisation=x&category=sales')),
    ).toEqual({ organisation: '', category: '', from: '', to: '' });
  });

  it('without an operator session: no message is shown and the session ends (no error banner)', async () => {
    renderScreen();
    await waitFor(() =>
      expect(within(table()).queryAllByRole('row').length).toBeLessThanOrEqual(1),
    );
    expect(screen.queryByText(mockOperatorSupportRequests()[0]?.reference ?? 'SR-')).toBeNull();
    expect(screen.queryByText('We could not load the support requests.')).toBeNull();
  });
});
