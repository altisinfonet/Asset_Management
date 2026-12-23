import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsApi, modelsApi } from '@/lib/registry/api';
import { modelStockApi } from '@/lib/stock/model-stock';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { uid } from '@/mocks/registry-fixtures';
import { registry } from '@/mocks/registry-state';
import { server } from '@/mocks/server';
import { setMockLabelDelay } from '@/mocks/w2-misc-handlers';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ModelsScreen } from '../settings/catalog-screens';
import { ModelView } from './model/model-view';
import { ReceiveScreen } from './receive/receive-screen';
import { StockScreen } from './stock-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** Permissions to withhold from the signed-in user (the mock roles hold every read permission). */
const withheld = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('@/lib/auth/auth-context', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/auth/auth-context')>();
  return {
    ...original,
    useAuth: () => {
      const auth = original.useAuth();
      return {
        ...auth,
        can: (permission: string | readonly string[] | undefined) => {
          const wanted = typeof permission === 'string' ? [permission] : [...(permission ?? [])];
          return auth.can(permission) && !wanted.every((p) => withheld.list.includes(p));
        },
      };
    },
  };
});

const CHROMEBOOK_3100 = uid('model', 1);
const LATITUDE = uid('model', 4);
const EB_X49 = uid('model', 9);

const serialsBox = () => screen.getByRole('textbox', { name: /Serial numbers, one per line/ });
const createButton = () => screen.getByRole('button', { name: /^Create( \d+)? assets?$/ });
const takenAsset = () => registry().assets.find((a) => !a.archived_at && a.serial)!;
let n = 0;
const fresh = () => `NEW-${Date.now().toString(36)}-${(n += 1)}`;

beforeEach(() => {
  resetRouter();
  withheld.list = [];
  seedSession(MOCK_ACCOUNTS.owner);
  setMockLabelDelay(0);
});
afterEach(() => setMockLabelDelay(1200));

describe('Stock: the Models tab', () => {
  it('lists the models with their units by state, each number a link to the asset list', async () => {
    window.history.pushState({}, '', '/stock?kind=model');
    const { container } = renderApp(<StockScreen />);
    expect(await screen.findByRole('tab', { name: 'Models' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const expected = await modelStockApi.get(CHROMEBOOK_3100);
    const row = await screen.findByRole('row', { name: /Chromebook 3100/ });
    expect(within(row).getByRole('link', { name: 'Chromebook 3100' })).toHaveAttribute(
      'href',
      `/stock/model?id=${CHROMEBOOK_3100}`,
    );
    const link = (name: RegExp) => within(row).getByRole('link', { name });
    expect(link(/in total: Chromebook 3100/)).toHaveTextContent(String(expected.counts.total));
    expect(link(/in total/)).toHaveAttribute('href', `/assets?model_id=${CHROMEBOOK_3100}`);
    expect(link(/in stock/)).toHaveAttribute(
      'href',
      `/assets?model_id=${CHROMEBOOK_3100}&state_type=deployable`,
    );
    expect(link(/ assigned/)).toHaveAttribute(
      'href',
      `/assets?model_id=${CHROMEBOOK_3100}&state_type=deployed`,
    );
    expect(link(/not deployable/)).toHaveAttribute(
      'href',
      `/assets?model_id=${CHROMEBOOK_3100}&state_type=undeployable%2Cpending%2Carchived`,
    );
    expect(link(/ lost/)).toHaveAttribute(
      'href',
      `/assets?model_id=${CHROMEBOOK_3100}&state_type=lost`,
    );
    expect(link(/ archived/)).toHaveAttribute(
      'href',
      `/assets?model_id=${CHROMEBOOK_3100}&archived=only`,
    );
    expect(within(row).queryByText('Low stock')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /EB-X49/ })).toHaveTextContent('Low stock');
    // Receive units in the toolbar and on every row
    expect(screen.getByRole('link', { name: 'Receive units' })).toHaveAttribute(
      'href',
      '/stock/receive',
    );
    expect(
      within(row).getByRole('link', { name: 'Receive units of Chromebook 3100' }),
    ).toHaveAttribute('href', `/stock/receive?model=${CHROMEBOOK_3100}`);
    await expectNoA11yViolations(container);
  });

  it('filters to the models at or below their minimum, and searches', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/stock?kind=model');
    renderApp(<StockScreen />);
    await screen.findByRole('row', { name: /Chromebook 3100/ });
    await user.click(screen.getByRole('checkbox', { name: 'Low stock only' }));
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Chromebook 3100/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('row', { name: /EB-X49/ })).toBeVisible();
    expect(screen.getByTestId('model-stock-range')).toHaveTextContent('Showing 1-1 of 1');
    await user.click(screen.getByRole('checkbox', { name: 'Low stock only' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zzzz');
    expect(await screen.findByRole('heading', { name: 'Nothing matches' })).toBeVisible();
  });

  it('offers no Receive units without asset:create', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    window.history.pushState({}, '', '/stock?kind=model');
    renderApp(<StockScreen />);
    await screen.findByRole('row', { name: /Chromebook 3100/ });
    expect(screen.queryByRole('link', { name: /Receive units/ })).not.toBeInTheDocument();
  });

  it('shows only the Models tab to a user who reads assets but no accessories or consumables', async () => {
    withheld.list = ['accessory:read', 'consumable:read'];
    renderApp(<StockScreen />);
    expect(await screen.findByRole('row', { name: /Chromebook 3100/ })).toBeVisible();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Models']);
  });

  it('keeps the accessory and consumable tabs without asset:read', async () => {
    withheld.list = ['asset:read'];
    renderApp(<StockScreen />);
    await screen.findByRole('tab', { name: 'Accessories' });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Accessories',
      'Consumables',
    ]);
  });
});

describe('ModelView', () => {
  it('shows the model, its units by state with links, the minimum and the Low stock badge', async () => {
    window.history.pushState({}, '', `/stock/model?id=${EB_X49}`);
    const { container } = renderApp(<ModelView />);
    expect(await screen.findByRole('heading', { level: 1, name: 'EB-X49' })).toBeVisible();
    const stock = await modelStockApi.get(EB_X49);
    const summary = screen.getByRole('region', { name: 'Units' });
    expect(within(summary).getByRole('link', { name: /in stock: EB-X49/ })).toHaveTextContent(
      String(stock.counts.in_stock),
    );
    expect(within(summary).getByRole('link', { name: /in total: EB-X49/ })).toHaveAttribute(
      'href',
      `/assets?model_id=${EB_X49}`,
    );
    expect(screen.getByTestId('model-minimum')).toHaveTextContent('3');
    expect(screen.getAllByText('Low stock').length).toBeGreaterThan(0);
    expect(screen.getByTestId('model-low-banner')).toHaveTextContent(
      `Low stock: ${stock.counts.in_stock} in stock (minimum 3).`,
    );
    expect(screen.getByRole('link', { name: 'Receive units' })).toHaveAttribute(
      'href',
      `/stock/receive?model=${EB_X49}`,
    );
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Details' })).toHaveTextContent('V11H982'),
    );
    await expectNoA11yViolations(container);
  });

  it('edits the minimum (If-Match from the model ETag); empty removes it and the badge', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', `/stock/model?id=${EB_X49}`);
    renderApp(<ModelView />);
    await user.click(await screen.findByRole('button', { name: 'Edit minimum' }));
    const dialog = await screen.findByRole('dialog', { name: 'Minimum in stock of EB-X49' });
    const field = within(dialog).getByRole('spinbutton', { name: 'Minimum in stock (optional)' });
    expect(field).toHaveValue(3);
    await user.clear(field);
    await user.type(field, '-2');
    await user.click(within(dialog).getByRole('button', { name: 'Save minimum' }));
    expect(
      await within(dialog).findByText('Enter a whole number from 0 to 100000, or leave it empty.'),
    ).toBeVisible();
    await user.clear(field);
    await user.click(within(dialog).getByRole('button', { name: 'Save minimum' }));
    expect(await screen.findByText('Minimum removed.')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId('model-minimum')).toHaveTextContent('No minimum'),
    );
    expect(screen.queryByTestId('model-low-banner')).not.toBeInTheDocument();
    expect((await modelsApi.get(EB_X49)).value.min_in_stock).toBeNull();
  });

  it('has no Edit minimum without catalog:manage, and no Receive units without asset:create', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    window.history.pushState({}, '', `/stock/model?id=${EB_X49}`);
    renderApp(<ModelView />);
    expect(await screen.findByRole('heading', { level: 1, name: 'EB-X49' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit minimum' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Receive units' })).not.toBeInTheDocument();
  });

  it('says in one line that there is no minimum and no detail, and opens the minimum from Set one', async () => {
    const user = userEvent.setup();
    const { value } = await modelsApi.get(EB_X49);
    const { etag } = await modelsApi.get(EB_X49);
    await modelsApi.update(
      value.id,
      { min_in_stock: null, model_number: null, eol_date: null, notes: null },
      etag,
    );
    window.history.pushState({}, '', `/stock/model?id=${EB_X49}`);
    renderApp(<ModelView />);
    const details = await screen.findByRole('region', { name: 'Details' });
    await waitFor(() => expect(details).toHaveTextContent('No details yet'));
    expect(within(details).queryByRole('term')).not.toBeInTheDocument();
    expect(screen.getByTestId('model-minimum')).toHaveTextContent('No minimum set');
    await user.click(screen.getByRole('button', { name: 'Set one' }));
    expect(await screen.findByRole('dialog', { name: 'Minimum in stock of EB-X49' })).toBeVisible();
  });

  it('does not claim there are no details when the catalogue record fails to load', async () => {
    const { etag } = await modelsApi.get(EB_X49);
    await modelsApi.update(EB_X49, { model_number: null }, etag);
    server.use(http.get(`/v1/models/${EB_X49}`, () => new HttpResponse(null, { status: 500 })));
    window.history.pushState({}, '', `/stock/model?id=${EB_X49}`);
    renderApp(<ModelView />);
    const details = await screen.findByRole('region', { name: 'Details' });
    await waitFor(() => expect(details).toHaveTextContent('We could not load this model.'));
    expect(details).not.toHaveTextContent('No details yet');
  });

  it('says so for an unknown model', async () => {
    window.history.pushState({}, '', `/stock/model?id=${uid('model', 999)}`);
    renderApp(<ModelView />);
    expect(await screen.findByTestId('model-not-found')).toBeVisible();
  });
});

describe('ReceiveScreen', () => {
  function open(model = LATITUDE) {
    window.history.pushState({}, '', `/stock/receive?model=${model}`);
    return renderApp(<ReceiveScreen />, { workflows: true });
  }

  it('preselects the model; Enter starts a new line and never sends the form; blank lines are ignored', async () => {
    const user = userEvent.setup();
    const posted = vi.fn();
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/v1/asset-receipts') {
        posted();
      }
    });
    const { container } = open();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /Model/ })).toHaveValue('Dell Latitude 5440'),
    );
    const a = fresh();
    const b = fresh();
    await user.type(serialsBox(), `${a}{Enter}{Enter}${b}{Enter}`);
    expect(serialsBox()).toHaveValue(`${a}\n\n${b}\n`);
    expect(screen.getByTestId('serial-count')).toHaveTextContent('2 serial numbers');
    expect(screen.getByTestId('serial-count')).toHaveTextContent('At most 500 per receipt');
    expect(posted).not.toHaveBeenCalled();
    expect(createButton()).toHaveTextContent('Create 2 assets');
    // Enter in a single-line field does not send the form either
    await user.type(
      screen.getByRole('textbox', { name: 'Order number (optional)' }),
      'PO-1{Enter}',
    );
    expect(posted).not.toHaveBeenCalled();
    expect(screen.queryByTestId('receipt-done')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('flags a repeated serial and one a live asset has, per line, and blocks Create until fixed', async () => {
    const user = userEvent.setup();
    open();
    const taken = takenAsset();
    const a = fresh();
    fireEvent.change(serialsBox(), { target: { value: `${a}\n\n${taken.serial}\n${a}` } });
    const problems = await screen.findByTestId('serial-problems');
    expect(problems).toHaveTextContent(
      `Line 4: Serial number ${a} appears more than once in the list.`,
    );
    expect(
      await within(problems).findByText(
        `Line 3: Serial number ${taken.serial} is already used by ${taken.asset_tag}.`,
      ),
    ).toBeVisible();
    expect(within(problems).getByRole('link', { name: 'Open the asset' })).toHaveAttribute(
      'href',
      `/assets/view?id=${taken.id}`,
    );
    expect(createButton()).toBeDisabled();
    expect(serialsBox()).toHaveAttribute('aria-invalid', 'true');
    await user.clear(serialsBox());
    await user.type(serialsBox(), a);
    await waitFor(() => expect(screen.queryByTestId('serial-problems')).not.toBeInTheDocument());
    expect(createButton()).toBeEnabled();
  });

  it('allows at most 500 serial numbers per receipt', async () => {
    open();
    const lines = Array.from({ length: 501 }, (_, i) => `BULK-${i}`).join('\n');
    fireEvent.change(serialsBox(), { target: { value: lines } });
    expect(screen.getByTestId('serial-count')).toHaveTextContent('501 serial numbers');
    expect(screen.getByText('At most 500 serial numbers per receipt. Remove 1.')).toBeVisible();
    expect(createButton()).toBeDisabled();
  });

  it('creates the assets, then prints their labels and lists them', async () => {
    const user = userEvent.setup();
    open();
    const serials = [fresh(), fresh(), fresh()];
    fireEvent.change(serialsBox(), { target: { value: serials.join('\n') } });
    await user.type(screen.getByRole('textbox', { name: 'Order number (optional)' }), 'PO-77');
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(await screen.findByRole('heading', { name: '3 assets created' })).toBeVisible();
    const listed = await assetsApi.list({ serial: serials[0] });
    expect(listed.data[0]).toMatchObject({ model_id: LATITUDE, order_number: 'PO-77' });

    const view = screen.getByRole('link', { name: 'View assets' });
    expect(view.getAttribute('href')).toMatch(/^\/assets\?receipt_id=/);

    await user.click(screen.getByRole('button', { name: 'Print labels for these assets' }));
    const dialog = await screen.findByRole('dialog', { name: 'Print labels' });
    expect(await within(dialog).findByTestId('labels-source')).toHaveTextContent(
      '3 assets match the current filter',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Receive more' }));
    expect(serialsBox()).toHaveValue('');
    expect(screen.getByRole('combobox', { name: /Model/ })).toHaveValue('Dell Latitude 5440');
    expect(screen.getByRole('textbox', { name: 'Order number (optional)' })).toHaveValue('PO-77');
  });

  it('says "1 asset created" for one unit', async () => {
    const user = userEvent.setup();
    open();
    fireEvent.change(serialsBox(), { target: { value: fresh() } });
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(await screen.findByRole('heading', { name: '1 asset created' })).toBeVisible();
  });

  it('keeps the Idempotency-Key for a retry of the same content, and takes a new one when it changes', async () => {
    const user = userEvent.setup();
    const keys: Array<string | null> = [];
    let failures = 2;
    server.use(
      http.post('/v1/asset-receipts', ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        if (failures > 0) {
          failures -= 1;
          return HttpResponse.error();
        }
        return undefined;
      }),
    );
    open();
    const a = fresh();
    fireEvent.change(serialsBox(), { target: { value: a } });
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(
      await screen.findByText('We could not create the assets. Nothing was saved.'),
    ).toBeVisible();
    // the same content again: the same key (a replay on the server)
    await user.click(createButton());
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
    // the content changes: a new key
    fireEvent.change(serialsBox(), { target: { value: `${a}\n${fresh()}` } });
    await waitFor(() => expect(createButton()).toHaveTextContent('Create 2 assets'));
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(await screen.findByRole('heading', { name: '2 assets created' })).toBeVisible();
    expect(keys).toHaveLength(3);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('shows the 422 of the receipt on the lines it names', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('/v1/asset-receipts/check', () => HttpResponse.json({ data: [] })),
      http.post('/v1/asset-receipts', () =>
        HttpResponse.json(
          {
            type: 'about:blank',
            title: 'Validation failed',
            status: 422,
            code: 'validation-failed',
            errors: [
              {
                pointer: '/serials/1',
                code: 'serial-taken',
                message: 'Serial number LATE-2 is already used by LAP00012.',
              },
            ],
          },
          { status: 422, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    open();
    // blank lines are not sent, so serial 1 is on line 3
    fireEvent.change(serialsBox(), { target: { value: 'LATE-1\n\nLATE-2' } });
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(
      await screen.findByText('Line 3: Serial number LATE-2 is already used by LAP00012.'),
    ).toBeVisible();
    expect(createButton()).toBeDisabled();
  });

  it('asks a location-scoped user for a location inside the scope', async () => {
    const user = userEvent.setup();
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    open();
    await screen.findByText(/Location/, { selector: 'label' });
    await waitFor(() =>
      expect(screen.getByText(/Location/, { selector: 'label' })).not.toHaveTextContent(
        '(optional)',
      ),
    );
    expect(screen.getByRole('combobox', { name: 'Location' })).toHaveAttribute(
      'aria-required',
      'true',
    );
    fireEvent.change(serialsBox(), { target: { value: fresh() } });
    await waitFor(() => expect(createButton()).toBeEnabled());
    await user.click(createButton());
    expect(await screen.findByText('This field is required.')).toBeVisible();
    expect(screen.queryByTestId('receipt-done')).not.toBeInTheDocument();
  });
});

describe('Settings, Models: Minimum in stock', () => {
  it('saves an optional minimum with the model, and empty clears it', async () => {
    const user = userEvent.setup();
    renderApp(<ModelsScreen />);
    await user.click(await screen.findByRole('button', { name: 'Edit Latitude 5440' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit model' });
    const field = within(dialog).getByRole('spinbutton', { name: 'Minimum in stock (optional)' });
    expect(field).toHaveValue(null);
    expect(dialog).toHaveTextContent('Leave it empty for no minimum.');
    await user.type(field, '4');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await modelsApi.get(LATITUDE)).value.min_in_stock).toBe(4);

    await user.click(screen.getByRole('button', { name: 'Edit Latitude 5440' }));
    const again = await screen.findByRole('dialog', { name: 'Edit model' });
    const minimum = within(again).getByRole('spinbutton', { name: 'Minimum in stock (optional)' });
    expect(minimum).toHaveValue(4);
    await user.clear(minimum);
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await modelsApi.get(LATITUDE)).value.min_in_stock).toBeNull();
  });
});
