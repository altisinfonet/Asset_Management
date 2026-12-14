import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardApi } from '@/lib/dashboard/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { DashboardWidgets } from './widgets';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** A bar's link: its name, then its count. */
const bar = (name: string | null, count: number) =>
  new RegExp(`^${(name ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*${count}$`);
const widget = (id: string) => screen.getByTestId(`widget-${id}`);
const loaded = async (id: string) => {
  await waitFor(() => expect(widget(id)).toHaveAttribute('aria-busy', 'false'));
  return widget(id);
};

describe('DashboardWidgets (M5-RPT-03)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('shows the counts by status, category and place, each a link to the filtered list', async () => {
    const counts = await dashboardApi.counts();
    const { container } = renderApp(<DashboardWidgets />);
    const card = await loaded('counts');
    const status = counts.by_status[0]!;
    expect(
      within(card).getByRole('link', { name: bar(status.name, status.count) }),
    ).toHaveAttribute('href', `/assets?status=${status.status_id}`);
    const category = counts.by_category[0]!;
    expect(
      within(card).getByRole('link', { name: bar(category.name, category.count) }),
    ).toHaveAttribute('href', `/assets?category=${category.category_id}`);
    const place = counts.by_location.find((l) => l.location_id)!;
    expect(within(card).getByRole('link', { name: bar(place.name, place.count) })).toHaveAttribute(
      'href',
      `/assets?location=${place.location_id}`,
    );
    // the owner runs reports: the widget links to the inventory report
    expect(
      within(card)
        .getByRole('link', { name: /Open the report/ })
        .getAttribute('href'),
    ).toBe('/reports/run?report=inventory');
    await loaded('activity');
    await loaded('expiring');
    // overdue returns and low stock are the dashboard's "Needs attention" panels, not second widgets (2026-12-08)
    expect(screen.queryByTestId('widget-overdue')).toBeNull();
    expect(screen.queryByTestId('widget-low-stock')).toBeNull();
    await expectNoA11yViolations(container);
  });

  it('lists expiring warranties and licences, and activity', async () => {
    const [expiring, activity] = await Promise.all([
      dashboardApi.expiring(),
      dashboardApi.activity(),
    ]);
    renderApp(<DashboardWidgets />);

    const exp = await loaded('expiring');
    expect(exp).toHaveTextContent('Expiring in the next 30 days');
    if (expiring.warranties.items[0]) {
      const w = expiring.warranties.items[0];
      expect(within(exp).getByRole('link', { name: new RegExp(w.asset_tag) })).toHaveAttribute(
        'href',
        `/assets/view?id=${w.asset_id}`,
      );
    }
    expect(within(exp).getByTestId('widget-expiring-licenses')).toBeVisible();
    expect(expiring.licenses).not.toBeNull();

    const act = await loaded('activity');
    // the mock's activity is the last 30 days of its seeded history: it can be empty on a later day
    if (activity.items.length > 0) {
      expect(within(act).getAllByRole('listitem')).toHaveLength(activity.items.length);
    } else {
      expect(within(act).queryAllByRole('listitem')).toHaveLength(0);
    }
  });

  it('shows a skeleton while a widget loads, then its empty state', async () => {
    server.use(
      http.get('/v1/dashboard/activity', async () => {
        await delay(200);
        return HttpResponse.json({ items: [] });
      }),
    );
    const { container } = renderApp(<DashboardWidgets />);
    expect(widget('activity')).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(0);
    expect(await within(await loaded('activity')).findByText(/Nothing happened/)).toBeVisible();
  });

  it('shows an error with a retry for one widget only, and recovers', async () => {
    const user = userEvent.setup();
    let failing = true;
    server.use(
      http.get('/v1/dashboard/activity', () =>
        failing ? HttpResponse.json({ title: 'boom' }, { status: 500 }) : undefined,
      ),
    );
    renderApp(<DashboardWidgets />);
    const act = await loaded('activity');
    expect(await within(act).findByText('We could not load this.')).toBeVisible();
    // the other widgets are not held up
    expect(within(await loaded('expiring')).queryByText('We could not load this.')).toBeNull();
    failing = false;
    await user.click(within(act).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(act).queryByText('We could not load this.')).toBeNull());
  });

  it('leaves out the licences when the server does (no license:read) and the report links for a viewer', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    server.use(
      http.get('/v1/dashboard/expiring', () =>
        HttpResponse.json({ days: 30, warranties: { count: 0, items: [] }, licenses: null }),
      ),
    );
    renderApp(<DashboardWidgets />);
    const exp = await loaded('expiring');
    expect(within(exp).queryByTestId('widget-expiring-licenses')).toBeNull();
    expect(within(exp).getByText('No warranty ends in this time.')).toBeVisible();
    await loaded('counts');
    expect(screen.queryByRole('link', { name: /Open the report/ })).toBeNull();
  });
});
