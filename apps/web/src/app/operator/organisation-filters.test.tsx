import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OperatorShell } from '@/components/operator/operator-shell';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { mutateOperator } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import {
  apiQuery,
  filtersFromParams,
  isFiltered,
  NO_FILTERS,
  paramsFromFilters,
} from './organisation-filters';
import { OrganisationsScreen } from './organisations-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/**
 * The Organisations filter bar (0.6.7, founder 2026-12-11): filters, sort and search kept in the
 * address, "Clear filters", the number found, and no axe violations, against the mock API (which
 * filters as the API does).
 */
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

const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).queryAllByRole('cell')[0]?.textContent ?? r.textContent);

const lastAddress = (fn: typeof router.push) => String(fn.mock.calls.at(-1)?.[0] ?? '');

describe('organisation filters in the address', () => {
  it('reads known values only, and writes nothing for the defaults', () => {
    const filters = filtersFromParams(
      new URLSearchParams(
        'status=suspended&plan=gold&owner=joined&from=2026-13-40&sort=-users&q=+acme+',
      ),
    );
    expect(filters).toEqual({
      ...NO_FILTERS,
      q: 'acme',
      status: 'suspended',
      owner: 'joined',
      sort: '-users',
    });
    expect(paramsFromFilters(filters).toString()).toBe(
      'q=acme&status=suspended&owner=joined&sort=-users',
    );
    expect(paramsFromFilters(NO_FILTERS).toString()).toBe('');
    expect(isFiltered({ ...NO_FILTERS, sort: 'name' })).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, support: 'granted' })).toBe(true);
  });

  it('maps "Lapsed" and the dates to the API query', () => {
    expect(
      apiQuery({ ...NO_FILTERS, plan: 'lapsed', from: '2026-03-01', to: '2026-02-01' }),
    ).toEqual({
      include_total: true,
      sort: '-created_at',
      lapsed: true,
      created_from: '2026-02-01',
      created_to: '2026-03-01',
    });
    expect(apiQuery({ ...NO_FILTERS, plan: 'pro', setup: 'open' }, 'c1')).toEqual({
      include_total: true,
      sort: '-created_at',
      plan: ['pro'],
      setup_guide: ['open'],
      cursor: 'c1',
    });
  });
});

describe('OrganisationsScreen filter bar', () => {
  beforeEach(() => {
    resetRouter();
    seedOperatorSession();
  });

  it('opens filtered from a link, shows the count, and has no axe violations', async () => {
    window.history.pushState({}, '', '/operator/?status=suspended');
    const { container } = renderConsole();
    expect(await screen.findByText('1 organisation')).toBeVisible();
    expect(names()).toEqual([expect.stringContaining('Globex Clinics')]);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Suspended');
    expect(screen.getByRole('group', { name: 'Filter organisations' })).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('pushes each filter to the address, combines them, and clears them', async () => {
    window.history.pushState({}, '', '/operator/');
    renderConsole();
    expect(await screen.findByText('7 organisations')).toBeVisible();
    const user = userEvent.setup();

    await user.click(screen.getByRole('combobox', { name: 'Plan' }));
    await user.click(await screen.findByRole('option', { name: 'Lapsed (contract ended)' }));
    expect(await screen.findByText('1 organisation')).toBeVisible();
    expect(names()).toEqual([expect.stringContaining('Hooli Systems')]);
    expect(router.push).toHaveBeenLastCalledWith('/operator?plan=lapsed', { scroll: false });

    await user.click(screen.getByRole('combobox', { name: 'Plan' }));
    await user.click(await screen.findByRole('option', { name: 'Any' }));
    await user.click(screen.getByRole('combobox', { name: 'Support access' }));
    await user.click(await screen.findByRole('option', { name: 'Granted' }));
    await waitFor(() => expect(names()).toEqual([expect.stringContaining('Stark Logistics')]));
    await user.click(screen.getByRole('combobox', { name: 'Owner' }));
    await user.click(await screen.findByRole('option', { name: 'Invitation pending' }));
    expect(await screen.findByText('0 organisations')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'No organisations match' })).toBeVisible();
    expect(lastAddress(router.push)).toBe('/operator?owner=pending&support=granted');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('7 organisations')).toBeVisible();
    expect(lastAddress(router.push)).toBe('/operator');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Owner' })).toHaveTextContent('Any');
  });

  it("shows each organisation's country and who pays, and filters by both (ED-86)", async () => {
    window.history.pushState({}, '', '/operator/');
    renderConsole();
    expect(await screen.findByText('7 organisations')).toBeVisible();
    expect(screen.getByTestId('country-stark-logistics')).toHaveTextContent(
      'IndiaPaid from United Kingdom',
    );
    expect(screen.getByTestId('country-initech-labs')).toHaveTextContent(
      'United StatesBilling details not entered',
    );
    expect(screen.getByTestId('country-acme-schools')).toHaveTextContent(/^India$/);
    const user = userEvent.setup();
    const country = screen.getByRole('combobox', { name: 'Country' });
    await user.type(country, 'India');
    await user.click(await screen.findByRole('option', { name: 'India' }));
    expect(await screen.findByText('2 organisations')).toBeVisible();
    expect(lastAddress(router.push)).toBe('/operator?country=IN');
    const paying = screen.getByRole('combobox', { name: 'Paying country' });
    await user.type(paying, 'Not entered');
    await user.click(await screen.findByRole('option', { name: 'Not entered' }));
    expect(await screen.findByText('0 organisations')).toBeVisible();
    expect(lastAddress(router.push)).toBe('/operator?country=IN&paying=none');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('7 organisations')).toBeVisible();
    // a link keeps them; an unknown code is dropped
    expect(filtersFromParams(new URLSearchParams('country=DE&paying=XX'))).toMatchObject({
      country: 'DE',
      paying: '',
    });
    expect(apiQuery({ ...NO_FILTERS, country: 'IN', paying: 'none' })).toMatchObject({
      country: ['IN'],
      paying_country: ['none'],
    });
  });

  it('filters by the creation dates and searches the owner email (the address follows, replaced)', async () => {
    window.history.pushState({}, '', '/operator/');
    renderConsole();
    await screen.findByText('7 organisations');
    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search organisations' }), 'pepper@');
    await waitFor(() => expect(names()).toEqual([expect.stringContaining('Stark Logistics')]));
    expect(router.replace).toHaveBeenLastCalledWith('/operator?q=pepper%40', { scroll: false });
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await screen.findByText('7 organisations');
    expect(screen.getByRole('searchbox', { name: 'Search organisations' })).toHaveValue('');

    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    await user.type(screen.getByLabelText('Created from'), day(80));
    await user.type(screen.getByLabelText('Created to'), day(30));
    expect(await screen.findByText('2 organisations')).toBeVisible();
    expect(names()).toEqual([
      expect.stringContaining('Globex Clinics'),
      expect.stringContaining('Stark Logistics'),
    ]);
  });

  it('sorts by a column header (aria-sort) and keeps the sort in the address', async () => {
    window.history.pushState({}, '', '/operator/?sort=-users');
    renderConsole();
    await screen.findByText('7 organisations');
    const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(name) });
    expect(header('Users')).toHaveAttribute('aria-sort', 'descending');
    expect(names()[0]).toContain('Hooli Systems');
    const user = userEvent.setup();
    await user.click(within(header('Organisation')).getByRole('button'));
    await waitFor(() => expect(header('Organisation')).toHaveAttribute('aria-sort', 'ascending'));
    expect(header('Users')).not.toHaveAttribute('aria-sort', 'descending');
    expect(names()[0]).toContain('Acme Schools');
    expect(router.push).toHaveBeenLastCalledWith('/operator?sort=name', { scroll: false });
    await user.click(within(header('Organisation')).getByRole('button'));
    await waitFor(() => expect(header('Organisation')).toHaveAttribute('aria-sort', 'descending'));
    expect(names()[0]).toContain('Vandelay Imports');
    // a third click goes back to the default: newest first (left out of the address)
    await user.click(within(header('Organisation')).getByRole('button'));
    await waitFor(() => expect(header('Created')).toHaveAttribute('aria-sort', 'descending'));
    expect(router.push).toHaveBeenLastCalledWith('/operator', { scroll: false });
  });

  it('pages through a long list with the filters kept', async () => {
    mutateOperator((state) => {
      for (let i = 0; i < 55; i++) {
        state.organisations.push({
          id: `0190a6b2-0000-7000-8000-${String(i).padStart(12, '0')}`,
          name: `Bulk ${String(i).padStart(2, '0')}`,
          slug: `bulk-${i}`,
          status: 'active',
          active_assets: i,
          users: 1,
          owner_email: null,
          owner_status: null,
          base_currency: 'USD',
          created_at: new Date(Date.now() - (600 + i) * 86_400_000).toISOString(),
        });
      }
    });
    window.history.pushState({}, '', '/operator/?status=active');
    renderConsole();
    expect(await screen.findByText('61 organisations')).toBeVisible();
    const pages = screen.getByRole('navigation', { name: 'Pages of organisations' });
    expect(within(pages).getByRole('button', { name: 'Previous' })).toBeDisabled();
    const user = userEvent.setup();
    await user.click(within(pages).getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(names()).toHaveLength(11));
    expect(names()[10]).toContain('Bulk 54');
    expect(within(pages).getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(within(pages).getByRole('button', { name: 'Previous' }));
    await waitFor(() => expect(names()).toHaveLength(50));
  });
});
