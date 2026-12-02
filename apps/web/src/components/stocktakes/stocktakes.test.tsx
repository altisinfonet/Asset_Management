import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StocktakesScreen } from '@/app/(app)/stocktakes/stocktakes-screen';
import { StocktakeView } from '@/app/(app)/stocktakes/view/stocktake-view';
import { stocktakesApi, type Stocktake } from '@/lib/stocktakes/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { uid } from '@/mocks/registry-fixtures';
import { registry } from '@/mocks/registry-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { createBody } from './new-stocktake-dialog';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const ROOM_101 = uid('location', 3);
const ROOM_204 = uid('location', 4);
let n = 0;
const key = () => `ui-stocktake-${(n += 1)}`;

/** Tags of ready, not checked-out assets of a room, by tag. */
function shelf(locationId: string): string[] {
  const data = registry();
  return data.assets
    .filter(
      (a) =>
        a.location_id === locationId &&
        !a.archived_at &&
        !a.current_assignment &&
        data.statusLabels.find((s) => s.id === a.status_id)?.state_type === 'deployable',
    )
    .map((a) => a.asset_tag)
    .sort();
}

async function openStocktake(name = 'Room 101 audit'): Promise<Stocktake> {
  const created = await stocktakesApi.create({ location_id: ROOM_101, name });
  window.history.pushState({}, '', `/stocktakes/view?id=${created.id}`);
  return created;
}

describe('stocktakes list', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('starts empty with a way to start one, then lists the running ones with progress', async () => {
    const first = renderApp(<StocktakesScreen />);
    expect(await screen.findByRole('heading', { name: 'No stocktakes yet' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'New stocktake' }).length).toBeGreaterThan(0);
    first.unmount();

    const s = await stocktakesApi.create({ location_id: ROOM_101, name: 'Room 101 audit' });
    await stocktakesApi.scan(s.id, { code: shelf(ROOM_101)[0]! }, key());
    const { container } = renderApp(<StocktakesScreen />);
    const row = await screen.findByRole('row', { name: /Room 101 audit/ });
    expect(row).toHaveTextContent('In progress');
    expect(row).toHaveTextContent('Room 101 and everything in it');
    expect(within(row).getByRole('progressbar')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Room 101 audit' })).toHaveAttribute(
      'href',
      `/stocktakes/view?id=${s.id}`,
    );
    await expectNoA11yViolations(container);
  });

  it('shows completed and cancelled ones on their tabs', async () => {
    const s = await stocktakesApi.create({ location_id: ROOM_204, name: 'Gone wrong' });
    await stocktakesApi.cancel(s.id);
    const user = userEvent.setup();
    renderApp(<StocktakesScreen />);
    await screen.findByRole('heading', { name: 'No stocktakes yet' });
    await user.click(screen.getByRole('tab', { name: 'Cancelled' }));
    expect(await screen.findByRole('row', { name: /Gone wrong/ })).toHaveTextContent('Cancelled');
  });

  it('asks what to count, then starts the stocktake and opens it', async () => {
    const user = userEvent.setup();
    renderApp(<StocktakesScreen />);
    await user.click((await screen.findAllByRole('button', { name: 'New stocktake' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'New stocktake' });
    await user.click(within(dialog).getByRole('button', { name: 'Start stocktake' }));
    expect(
      await within(dialog).findByText('Choose a place, a saved filter or a category.'),
    ).toBeVisible();
    const place = within(dialog).getByRole('combobox', { name: /^Place/ });
    await user.click(place);
    await user.type(place, 'Room 101');
    await user.keyboard('{Enter}');
    expect(
      within(dialog).getByRole('checkbox', { name: 'Include everything inside it' }),
    ).toBeChecked();
    await user.type(within(dialog).getByLabelText('Name'), 'Q4 Room 101');
    await expectNoA11yViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Start stocktake' }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/stocktakes\/view\?id=/)),
    );
    expect((await stocktakesApi.list()).data[0]).toMatchObject({
      name: 'Q4 Room 101',
      location_id: ROOM_101,
    });
  });

  it('builds the create body from the chosen parts only', () => {
    expect(
      createBody({
        location: ROOM_101,
        sublocations: false,
        view: '',
        category: 'c1',
        name: '  ',
        note: ' shelf ',
      }),
    ).toEqual({
      location_id: ROOM_101,
      include_sublocations: false,
      category_id: 'c1',
      note: 'shelf',
    });
  });

  it('gives an Auditor the list and New stocktake (ED-51)', async () => {
    seedSession(MOCK_ACCOUNTS.auditor);
    renderApp(<StocktakesScreen />);
    expect(await screen.findByRole('heading', { name: 'No stocktakes yet' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'New stocktake' }).length).toBeGreaterThan(0);
  });
});

describe('one stocktake', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('confirms scans inline: found, again, unexpected and unknown, with the counts following', async () => {
    const s = await openStocktake();
    const user = userEvent.setup();
    const { container } = renderApp(<StocktakeView />);
    const field = await screen.findByRole('textbox', { name: 'Scan or type tag to confirm' });
    const result = screen.getByTestId('stocktake-scan-result');
    expect(result).toHaveTextContent('Nothing scanned yet.');
    const tag = shelf(ROOM_101)[0]!;

    await user.type(field, `${tag}{Enter}`);
    await waitFor(() => expect(result).toHaveTextContent(`Found ${tag}`));
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-counts')).toHaveTextContent('Found 1'),
    );
    expect(field).toHaveValue('');

    await user.type(field, `${tag}{Enter}`);
    await waitFor(() => expect(result).toHaveTextContent('was already counted'));

    const stray = shelf(ROOM_204)[0]!;
    await user.type(field, `${stray}{Enter}`);
    await waitFor(() => expect(result).toHaveTextContent(`Not expected here: ${stray}`));
    expect(result).toHaveTextContent('registered at Room 204');

    await user.type(field, 'NO-SUCH-CODE{Enter}');
    await waitFor(() => expect(result).toHaveTextContent('Unknown code: NO-SUCH-CODE'));
    expect((await stocktakesApi.get(s.id)).counts).toMatchObject({
      found: 1,
      unexpected: 1,
      unknown: 1,
    });
    await expectNoA11yViolations(container);
  });

  it('marks an expected asset found or missing by hand, and takes it back', async () => {
    const s = await openStocktake();
    const user = userEvent.setup();
    renderApp(<StocktakeView />);
    const tag = shelf(ROOM_101)[0]!;
    await user.click(await screen.findByRole('button', { name: `Mark ${tag} missing` }));
    expect(await screen.findByRole('button', { name: `Undo the count of ${tag}` })).toBeVisible();
    expect((await stocktakesApi.get(s.id)).counts.missing).toBe(1);
    await user.click(screen.getByRole('button', { name: `Undo the count of ${tag}` }));
    expect(await screen.findByRole('button', { name: `Mark ${tag} found` })).toBeVisible();
    expect((await stocktakesApi.get(s.id)).counts.missing).toBe(0);
  });

  it('finishes with per-item and bulk choices: the body says what to do, the answer what was done', async () => {
    const s = await openStocktake();
    const [one, two] = shelf(ROOM_101);
    const stray = shelf(ROOM_204)[0]!;
    await stocktakesApi.scan(s.id, { code: one! }, key());
    await stocktakesApi.scan(s.id, { code: stray }, key());
    window.history.pushState({}, '', `/stocktakes/view?id=${s.id}&tab=variance`);
    const complete = vi.spyOn(stocktakesApi, 'complete');
    const user = userEvent.setup();
    renderApp(<StocktakeView />);

    // the stray asset: move it here
    await user.click(await screen.findByRole('combobox', { name: `When finishing, ${stray}` }));
    await user.click(await screen.findByRole('option', { name: 'Move here' }));
    // asset two: selected and marked lost in bulk
    await user.click(screen.getByRole('checkbox', { name: `Select row ${two}` }));
    await user.click(screen.getByRole('button', { name: 'Mark lost' }));
    expect(await screen.findByText('1 item set.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Finish stocktake...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finish Room 101 audit' });
    await waitFor(() =>
      expect(within(dialog).getByTestId('finish-plan')).toHaveTextContent(/mark 1 lost, move 1/),
    );
    expect(
      within(dialog).getByRole('combobox', { name: `When finishing, ${two}` }),
    ).toHaveTextContent('Mark lost');
    await expectNoA11yViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Complete stocktake' }));
    expect(await within(dialog).findByTestId('finish-result')).toHaveTextContent(
      '2 applied, 0 failed',
    );
    const [, body, idempotencyKey] = complete.mock.calls[0]!;
    expect(body.missing_action).toBe('ignore');
    expect(body.unexpected_action).toBe('ignore');
    expect(body.resolutions).toHaveLength(2);
    expect(body.resolutions!.map((r) => r.action).sort()).toEqual(['mark_lost', 'move']);
    expect(idempotencyKey).toMatch(/.{8,}/);
    complete.mockRestore();

    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).at(-1)!);
    // the completed page shows what each resolution did
    expect(await screen.findByTestId('stocktake-resolutions')).toHaveTextContent(
      '1 marked lost, 1 moved',
    );
    expect(screen.queryByRole('textbox', { name: 'Scan or type tag to confirm' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Finish stocktake...' })).toBeNull();
  });

  it('cancels after a confirmation', async () => {
    const s = await openStocktake();
    const user = userEvent.setup();
    renderApp(<StocktakeView />);
    await user.click(await screen.findByRole('button', { name: 'Cancel stocktake' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel Room 101 audit?' });
    await user.type(within(dialog).getByLabelText('Reason (optional)'), 'Wrong room');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel stocktake' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Cancel Room 101 audit?' })).toBeNull(),
    );
    expect(await stocktakesApi.get(s.id)).toMatchObject({
      status: 'cancelled',
      note: 'Wrong room',
    });
  });

  it('offers the CSV export of the variance only to who may export', async () => {
    await openStocktake();
    const owner = renderApp(<StocktakeView />);
    expect(await screen.findByRole('button', { name: 'Export variance (CSV)' })).toBeVisible();
    owner.unmount();
    seedSession(MOCK_ACCOUNTS.auditor);
    renderApp(<StocktakeView />);
    await screen.findByRole('textbox', { name: 'Scan or type tag to confirm' });
    expect(screen.queryByRole('button', { name: 'Export variance (CSV)' })).toBeNull();
  });

  it('lets an Auditor count and finish, but Mark lost and Move are off with the reason', async () => {
    const s = await openStocktake();
    seedSession(MOCK_ACCOUNTS.auditor);
    const stray = shelf(ROOM_204)[0]!;
    await stocktakesApi.scan(s.id, { code: stray }, key());
    window.history.pushState({}, '', `/stocktakes/view?id=${s.id}&tab=unexpected`);
    const user = userEvent.setup();
    renderApp(<StocktakeView />);
    expect(
      (await screen.findAllByText(/marking assets lost or moving them needs permission/i))[0],
    ).toBeVisible();
    await user.click(await screen.findByRole('combobox', { name: `When finishing, ${stray}` }));
    expect(
      await screen.findByRole('option', { name: 'Move here (needs asset editing)' }),
    ).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('checkbox', { name: `Select row ${stray}` }));
    expect(screen.getByRole('button', { name: 'Mark lost' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move here' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Finish stocktake...' }));
    const dialog = await screen.findByRole('dialog', { name: 'Finish Room 101 audit' });
    await waitFor(() =>
      expect(within(dialog).getByTestId('finish-plan')).toHaveTextContent(/mark 0 lost, move 0/),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Complete stocktake' }));
    expect(await within(dialog).findByTestId('finish-result')).toHaveTextContent('0 applied');
  });

  it('follows a stocktake without counting it for someone without stocktake:manage', async () => {
    await openStocktake();
    seedSession(MOCK_ACCOUNTS.owner);
    const { updateState, findUser } = await import('@/mocks/state');
    // a custom role with read only (no seeded account has it)
    updateState((state) => {
      const base = findUser(MOCK_ACCOUNTS.owner)!;
      state.users['reader@example.org'] = {
        ...base,
        id: '0190a6b2-0000-7000-8000-000000000099',
        email: 'reader@example.org',
        permissions: ['asset:read', 'location:read', 'stocktake:read'],
      };
    });
    seedSession('reader@example.org');
    renderApp(<StocktakeView />);
    expect(
      await screen.findByText(/Counting and closing it need the stocktake role/),
    ).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Scan or type tag to confirm' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Finish stocktake...' })).toBeNull();
  });

  it('says so when the stocktake is not there', async () => {
    window.history.pushState({}, '', `/stocktakes/view?id=${uid('location', 99)}`);
    renderApp(<StocktakeView />);
    expect(
      await screen.findByRole('heading', {
        name: 'This stocktake does not exist or is outside your locations.',
      }),
    ).toBeVisible();
  });
});
