import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overviewApi, rangeDates } from '@/lib/reports/overview';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ReportsOverviewScreen } from './overview-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const open = (query = '') =>
  window.history.pushState({}, '', `/reports${query ? `?${query}` : ''}`);

describe('Reports overview (2026-12-08)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the cards with their change, the four charts and every report grouped, with no axe violations', async () => {
    open();
    const data = await overviewApi.get(rangeDates({ range: '30d' })!);
    const { container } = renderApp(<ReportsOverviewScreen />);
    const overdue = await screen.findByTestId('overview-card-overdue_returns');
    const card = data.cards.find((c) => c.key === 'overdue_returns')!;
    expect(overdue).toHaveTextContent(String(card.value));
    expect(overdue).toHaveTextContent(/vs |same as |was 0 |no change/);
    expect(overdue).toHaveAttribute('href', '/reports/run?report=assets_by_assignee&overdue=true');
    expect(screen.getByTestId('overview-card-open_repairs')).toHaveAttribute('href', '/repairs');
    expect(screen.getAllByTestId(/^overview-card-/)).toHaveLength(6);
    // one short line under the picker; the details wait behind the info button next to "Summary"
    expect(screen.getByTestId('overview-period')).toHaveTextContent(
      / – .* · compared with .* – .* · As of /,
    );
    expect(screen.getByTestId('overview-period')).not.toHaveTextContent('UTC');
    expect(screen.queryByTestId('overview-cards-about')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'About these numbers' }));
    const about = screen.getByTestId('overview-cards-about');
    expect(about).toHaveTextContent(
      'Days are counted in Asia/Kolkata, the time zone of the organisation.',
    );
    expect(about).toHaveTextContent(/Now, compared with/);
    expect(about).toHaveTextContent(/Missing in stocktakes counts the stocktakes completed/);
    for (const chart of ['assets', 'people', 'stock', 'licenses']) {
      expect(screen.getByTestId(`overview-chart-${chart}`)).toBeVisible();
    }
    const assets = screen.getByTestId('overview-chart-assets');
    expect(within(assets).getByText('Per day')).toBeVisible();
    expect(within(assets).getByText('Check-outs')).toBeVisible();
    expect(within(assets).getByText('Previous period (dashed)')).toBeVisible();
    // every report the user may run, as a card in its group
    const inventory = await screen.findByTestId('report-card-inventory');
    expect(inventory).toHaveAttribute('href', '/reports/run?report=inventory');
    expect(screen.getByRole('heading', { name: 'Custody and loans' })).toBeVisible();
    expect(screen.getAllByTestId(/^report-card-/)).toHaveLength(11);
    // one panel per group: the group name with its count, then a row per report with a one-line description
    const custody = screen.getByTestId('report-group-custody');
    expect(within(custody).getByRole('heading', { name: 'Custody and loans' })).toBeVisible();
    expect(custody).toHaveTextContent('3 reports');
    expect(screen.getByTestId('report-group-licenses')).toHaveTextContent('1 report');
    expect(screen.getAllByTestId(/^report-group-/)).toHaveLength(5);
    expect(inventory).toHaveTextContent('Every asset with its details');
    expect(inventory).toHaveAttribute('title', expect.stringContaining('purchase and warranty'));
    await expectNoA11yViolations(container);
  });

  it('keeps the period in the address and asks the server for it', async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.url.includes('/v1/reports/overview')) asked.push(request.url);
    });
    open('range=7d');
    renderApp(<ReportsOverviewScreen />);
    await screen.findByTestId('overview-card-overdue_returns');
    const week = rangeDates({ range: '7d' })!;
    expect(asked.at(-1)).toContain(`from=${week.from}&to=${week.to}`);
    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(screen.getByRole('option', { name: 'Last 12 months' }));
    expect(router.replace).toHaveBeenLastCalledWith('/reports?range=12m', { scroll: false });
    await waitFor(() =>
      expect(
        within(screen.getByTestId('overview-chart-assets')).getByText('Per month'),
      ).toBeVisible(),
    );
    // a custom period: shown only once it is valid
    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(screen.getByRole('option', { name: 'Custom' }));
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    fireEvent.change(from, { target: { value: '2026-11-20' } });
    fireEvent.change(to, { target: { value: '2026-11-10' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/on or before the end/);
    expect(screen.getByRole('button', { name: 'Show' })).toBeDisabled();
    fireEvent.change(to, { target: { value: '2026-11-26' } });
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(router.replace).toHaveBeenLastCalledWith(
      '/reports?range=custom&from=2026-11-20&to=2026-11-26',
      { scroll: false },
    );
    await waitFor(() => expect(asked.at(-1)).toContain('from=2026-11-20&to=2026-11-26'));
    server.events.removeAllListeners();
  });

  it('forwards an old link to a report to the report runner', async () => {
    open('report=cost_summary&group_by=location');
    renderApp(<ReportsOverviewScreen />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(
        '/reports/run?report=cost_summary&group_by=location',
      ),
    );
  });

  it('opens the numbers of a chart as a table, reads a point with the keyboard and downloads the CSV', async () => {
    const user = userEvent.setup();
    const created: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      created.push(blob as Blob);
      return 'blob:overview';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    open('range=7d');
    renderApp(<ReportsOverviewScreen />);
    const chart = await screen.findByTestId('overview-chart-people');
    await user.click(within(chart).getByRole('button', { name: 'Show the numbers' }));
    const table = within(chart).getByTestId('overview-chart-people-table');
    // seven days and the total
    expect(within(table).getAllByRole('row')).toHaveLength(1 + 7 + 1);
    expect(within(table).getByRole('columnheader', { name: /Added/ })).toBeVisible();

    const plot = within(chart).getByTestId('overview-chart-people-plot');
    act(() => plot.focus());
    expect(plot).toHaveFocus();
    expect(await within(chart).findByTestId('overview-chart-people-tooltip')).toBeVisible();
    await user.keyboard('{Home}');
    const week = rangeDates({ range: '7d' })!;
    const label = new Date(`${week.from}T00:00:00Z`).toLocaleDateString('en', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(plot).toHaveAccessibleDescription(new RegExp(label));

    await user.click(within(chart).getByRole('button', { name: 'Download CSV: People' }));
    expect(click).toHaveBeenCalled();
    const text = await created[0]!.text();
    expect(text.split('\r\n')[0]).toBe(
      '﻿From,To,Added,Added (previous period),Archived,Archived (previous period)'.replace('﻿', ''),
    );
    expect(text.split('\r\n')[1]).toMatch(
      new RegExp(`^${week.from},${week.from},\\d+,\\d+,\\d+,\\d+$`),
    );
  });

  it('shows only what the user may read, and an empty chart when nothing happened', async () => {
    server.use(
      http.get('/v1/reports/overview', () =>
        HttpResponse.json({
          from: '2026-12-01',
          to: '2026-12-02',
          previous_from: '2026-11-29',
          previous_to: '2026-11-30',
          days: 2,
          interval: 'day',
          time_zone: 'UTC',
          as_of: '2026-12-05T10:00:00Z',
          buckets: [
            { start: '2026-12-01', end: '2026-12-01' },
            { start: '2026-12-02', end: '2026-12-02' },
          ],
          cards: [{ key: 'warranties_ending', kind: 'point_in_time', value: 4, previous: 0 }],
          charts: [
            {
              key: 'assets',
              series: [
                { key: 'checkouts', values: [0, 0], previous: [0, 0], total: 0, previous_total: 0 },
              ],
            },
          ],
        }),
      ),
    );
    open('range=custom&from=2026-12-01&to=2026-12-02');
    renderApp(<ReportsOverviewScreen />);
    const card = await screen.findByTestId('overview-card-warranties_ending');
    // nothing to compare with: neutral wording, never a percentage
    expect(card).toHaveTextContent('was 0 on');
    expect(card).not.toHaveTextContent('%');
    expect(screen.getAllByTestId(/^overview-card-/)).toHaveLength(1);
    expect(screen.getByTestId('overview-chart-assets-empty')).toHaveTextContent(
      'Nothing happened in this period.',
    );
    expect(screen.queryByTestId('overview-chart-people')).toBeNull();
    // a period that has ended: the info button says what the cards count
    await userEvent.setup().click(screen.getByRole('button', { name: 'About these numbers' }));
    expect(screen.getByTestId('overview-cards-about')).toHaveTextContent(
      'At the end of the period, compared with its first day.',
    );
  });

  it('words the change of a card: pill with an arrow, 0 before, no change, same; the stocktake hint is a title', async () => {
    server.use(
      http.get('/v1/reports/overview', () =>
        HttpResponse.json({
          from: '2026-11-09',
          to: '2026-12-08',
          previous_from: '2026-10-10',
          previous_to: '2026-11-08',
          days: 30,
          interval: 'day',
          time_zone: 'UTC',
          as_of: '2026-12-08T10:00:00Z',
          buckets: [],
          cards: [
            { key: 'overdue_returns', kind: 'point_in_time', value: 10, previous: 5 },
            { key: 'licenses_full', kind: 'point_in_time', value: 1, previous: 4 },
            { key: 'licenses_expiring', kind: 'point_in_time', value: 3, previous: 3 },
            { key: 'warranties_ending', kind: 'point_in_time', value: 0, previous: 0 },
            { key: 'open_repairs', kind: 'point_in_time', value: 2, previous: 0 },
            { key: 'stocktake_missing', kind: 'period', value: 6, previous: 0 },
          ],
          charts: [],
        }),
      ),
    );
    open('range=30d');
    renderApp(<ReportsOverviewScreen />);
    const up = await screen.findByTestId('overview-card-overdue_returns');
    expect(up).toHaveTextContent('up 100% compared with Nov 9, 2026 (5)');
    // a rise is the danger tone, a fall the success tone, never the only signal (arrow + number + sentence)
    expect(within(up).getByText('100%').className).toContain('bg-danger-subtle');
    expect(screen.getByTestId('overview-card-licenses_full')).toHaveTextContent(
      'down 75% compared with Nov 9, 2026 (4)',
    );
    expect(
      within(screen.getByTestId('overview-card-licenses_full')).getByText('75%').className,
    ).toContain('bg-success-subtle');
    expect(screen.getByTestId('overview-card-licenses_expiring')).toHaveTextContent(
      'same as Nov 9, 2026 (3)',
    );
    expect(screen.getByTestId('overview-card-warranties_ending')).toHaveTextContent('no change');
    expect(screen.getByTestId('overview-card-open_repairs')).toHaveTextContent(
      'was 0 on Nov 9, 2026',
    );
    const missing = screen.getByTestId('overview-card-stocktake_missing');
    expect(missing).toHaveTextContent('was 0 in the 30 days before');
    expect(missing).toHaveAttribute('title', 'In stocktakes completed in the period');
    expect(missing).not.toHaveTextContent('In stocktakes completed in the period');
    expect(screen.getByTestId('overview-card-overdue_returns')).not.toHaveAttribute('title');
  });

  it('shows an error with a retry', async () => {
    server.use(
      http.get('/v1/reports/overview', () => HttpResponse.json({ title: 'boom' }, { status: 500 })),
    );
    open();
    renderApp(<ReportsOverviewScreen />);
    expect(await screen.findByText('The overview could not be loaded.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
