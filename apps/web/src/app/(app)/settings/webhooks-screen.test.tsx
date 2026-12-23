import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webhooksApi } from '@/lib/webhooks/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { MOCK_WEBHOOK_IDS, setMockWebhookTiming } from '@/mocks/webhook-handlers';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsGate } from './settings-gate';
import { SettingsNav } from './settings-nav';
import { SettingsSectionScreen } from './settings-section';
import { WebhookView } from './webhooks/view/webhook-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const SECRET = /^whsec_[A-Za-z0-9_-]{43}$/;

function openEndpoint(id: string) {
  window.history.pushState({}, '', `/settings/webhooks/view?id=${id}`);
  return renderApp(<WebhookView />);
}

/** Picks an action of the header's More menu. */
async function fromMore(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

describe('Settings > Webhooks (M5-HOOK)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
    setMockWebhookTiming(0);
    // jsdom is not a secure context: copying goes through execCommand, which it lacks
    document.execCommand = vi.fn(() => true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('lists the endpoints with their status, last delivery and failures in a row', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="webhooks" />);
    expect(await screen.findByRole('heading', { name: 'Webhooks' })).toBeVisible();
    const table = await screen.findByRole('table', { name: 'Webhook endpoints' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3));
    const helpdesk = within(table).getByRole('row', { name: /helpdesk\.example\.com/ });
    expect(helpdesk).toHaveTextContent('Helpdesk sync');
    expect(helpdesk).toHaveTextContent('4 events');
    expect(helpdesk).toHaveTextContent('Active');
    expect(helpdesk).toHaveTextContent('Failed');
    const crm = within(table).getByRole('row', { name: /crm-down\.example\.net/ });
    expect(crm).toHaveTextContent('Paused after failures');
    expect(crm).toHaveTextContent('40');
    expect(
      within(helpdesk).getByRole('link', {
        name: 'https://helpdesk.example.com/hooks/asset-tracker',
      }),
    ).toHaveAttribute('href', `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.helpdesk}`);
    expect(screen.getByRole('button', { name: 'Add endpoint' })).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('explains webhooks when there are none', async () => {
    vi.spyOn(webhooksApi, 'list').mockResolvedValue({
      data: [],
      page: { next_cursor: null, has_more: false },
    });
    renderApp(<SettingsSectionScreen section="webhooks" />);
    expect(await screen.findByText('No webhook endpoints yet')).toBeVisible();
    expect(screen.getByText(/A webhook endpoint is an address of another system/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add endpoint' })).toBeVisible();
  });

  it('adds an endpoint: checks the form, shows the API refusal under the field, then the secret once with Copy', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(webhooksApi, 'create');
    renderApp(<SettingsSectionScreen section="webhooks" />);
    await user.click(await screen.findByRole('button', { name: 'Add endpoint' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    // the events are grouped, one collapsed row per group with a summary
    for (const group of ['Assets', 'Licences', 'Stocktakes', 'Loans']) {
      const row = within(dialog).getByRole('button', { name: new RegExp(`^${group}`) });
      expect(row).toHaveAttribute('aria-expanded', 'false');
      expect(row).toHaveTextContent('None');
    }
    expect(within(dialog).getByText('0 chosen')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    expect(await within(dialog).findByText('Enter the address of the endpoint.')).toBeVisible();
    expect(within(dialog).getByText('Choose at least one event.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();

    // the API refuses a plain-http address: its message shows under the URL
    await user.type(within(dialog).getByLabelText(/^Endpoint URL/), 'http://hooks.example.com/x');
    await user.click(within(dialog).getByRole('button', { name: /^Assets/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /An asset was checked out/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));
    expect(
      await within(dialog).findByText('Use an address that starts with https://.'),
    ).toBeVisible();
    expect(within(dialog).getByLabelText(/^Endpoint URL/)).toHaveAttribute('aria-invalid', 'true');

    const url = within(dialog).getByLabelText(/^Endpoint URL/);
    await user.clear(url);
    await user.type(url, 'https://hooks.example.com/asset-tracker');
    await user.type(within(dialog).getByLabelText(/^Description/), 'Chat alerts');
    await user.click(within(dialog).getByRole('button', { name: /^Licences/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /A licence ends soon/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add endpoint' }));

    const done = await screen.findByRole('dialog', { name: 'Endpoint added' });
    expect(create).toHaveBeenLastCalledWith({
      url: 'https://hooks.example.com/asset-tracker',
      description: 'Chat alerts',
      events: ['asset.checked_out', 'license.expiring'],
    });
    expect(
      within(done).getByText('Copy this secret now. You will not see it again.'),
    ).toBeVisible();
    const secret = within(done).getByTestId('webhook-secret').textContent ?? '';
    expect(secret).toMatch(SECRET);
    expect(
      within(done).getByText(/"Webhooks" user guide \(section "Check the signature"\)/),
    ).toBeVisible();
    await user.click(within(done).getByRole('button', { name: 'Copy secret' }));
    expect(await within(done).findByRole('button', { name: 'Copied' })).toBeVisible();
    expect(document.execCommand).toHaveBeenCalledWith('copy');
    await expectNoA11yViolations(document.body);

    await user.click(within(done).getByRole('button', { name: 'I have copied the secret' }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/settings\/webhooks\/view\?id=/),
      ),
    );
    // shown once: gone from the page, and no read of the endpoint returns it
    expect(screen.queryByText(secret)).not.toBeInTheDocument();
    const listed = await webhooksApi.list();
    expect(JSON.stringify(listed)).not.toContain(secret);
  });

  it('picks events by group: a tri-state box, a summary, Select all and Clear all', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="webhooks" />);
    await user.click(await screen.findByRole('button', { name: 'Add endpoint' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    const assets = within(dialog).getByTestId('webhook-group-assets');
    const box = within(assets).getByRole('checkbox', { name: 'All of Assets' });
    expect(box).not.toBeChecked();
    // one event: the group box is mixed and the summary says 1 of 5
    await user.click(within(dialog).getByRole('button', { name: /^Assets/ }));
    await user.click(within(assets).getByRole('checkbox', { name: /An asset was checked in/ }));
    expect(box).toHaveAttribute('aria-checked', 'mixed');
    expect(within(assets).getByRole('button', { name: /^Assets/ })).toHaveTextContent('1 of 5');
    expect(within(dialog).getByText('1 chosen')).toBeVisible();
    // the group box chooses all five, then none
    await user.click(box);
    expect(box).toBeChecked();
    expect(within(dialog).getByText('5 chosen')).toBeVisible();
    await user.click(box);
    expect(within(dialog).getByText('0 chosen')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Select all' }));
    expect(within(dialog).getByText('8 chosen')).toBeVisible();
    expect(
      within(within(dialog).getByTestId('webhook-group-loans')).getByRole('checkbox', {
        name: 'All of Loans',
      }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Clear all' }));
    expect(within(dialog).getByText('0 chosen')).toBeVisible();
    await expectNoA11yViolations(dialog);
  });

  it('hides the event codes until "Show event codes" is on, and remembers the choice', async () => {
    const user = userEvent.setup();
    window.localStorage.removeItem('at.webhooks.showCodes');
    const view = renderApp(<SettingsSectionScreen section="webhooks" />);
    await user.click(await screen.findByRole('button', { name: 'Add endpoint' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    await user.click(within(dialog).getByRole('button', { name: /^Assets/ }));
    const area = within(dialog).getByTestId('webhook-group-assets');
    // the code is the tooltip, not text
    expect(within(area).getByTitle('asset.checked_in')).toHaveTextContent(
      'An asset was checked in.',
    );
    expect(within(area).queryByText('asset.checked_in')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Show event codes' }));
    expect(within(area).getByText('asset.checked_in')).toBeVisible();
    expect(within(area).getByText('asset.created')).toBeVisible();
    await expectNoA11yViolations(dialog);
    expect(window.localStorage.getItem('at.webhooks.showCodes')).toBe('1');

    // closed and opened again: still on
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Add endpoint' }));
    dialog = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    expect(within(dialog).getByRole('checkbox', { name: 'Show event codes' })).toBeChecked();
    view.unmount();
    window.localStorage.removeItem('at.webhooks.showCodes');
  });

  it('opens the groups that already have a chosen event when an endpoint is edited', async () => {
    const user = userEvent.setup();
    openEndpoint(MOCK_WEBHOOK_IDS.helpdesk);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit webhook endpoint' });
    // Helpdesk sync: three asset events and one loan event
    const expanded = (group: RegExp) =>
      within(dialog).getByRole('button', { name: group }).getAttribute('aria-expanded');
    expect(expanded(/^Assets/)).toBe('true');
    expect(expanded(/^Loans/)).toBe('true');
    expect(expanded(/^Licences/)).toBe('false');
    expect(expanded(/^Stocktakes/)).toBe('false');
    expect(within(dialog).getByText('4 chosen')).toBeVisible();
    expect(within(dialog).getByRole('checkbox', { name: /An asset was checked in/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /A loaned item was not/ })).toBeChecked();
  });

  it('shows one endpoint with its health and a log of failed and replayed deliveries', async () => {
    const { container } = openEndpoint(MOCK_WEBHOOK_IDS.helpdesk);
    expect(await screen.findByTestId('webhook-url')).toHaveTextContent(
      'https://helpdesk.example.com/hooks/asset-tracker',
    );
    expect(screen.getByTestId('webhook-status')).toHaveTextContent('Active');
    expect(screen.getByTestId('webhook-failures')).toHaveTextContent('2');
    expect(screen.getByTestId('webhook-secret-state')).toHaveTextContent(
      'Not changed since the endpoint was added',
    );
    const table = await screen.findByRole('table', { name: 'Deliveries' });
    const dead = within(table).getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.dead}`);
    expect(dead).toHaveTextContent('Failed');
    expect(dead).toHaveTextContent('500');
    expect(dead).toHaveTextContent('8');
    const replay = within(table).getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.replay}`);
    expect(replay).toHaveTextContent('Delivered');
    expect(replay).toHaveTextContent('Sent again');
    expect(
      within(table).getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.retrying}`),
    ).toHaveTextContent('Will retry');
    // 29 deliveries: the first 25, then Load more
    expect(within(table).getAllByRole('row')).toHaveLength(26);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(30));
    await expectNoA11yViolations(container);
  });

  it('opens a delivery with its request, response and attempts, and sends it again', async () => {
    const user = userEvent.setup();
    openEndpoint(MOCK_WEBHOOK_IDS.helpdesk);
    const table = await screen.findByRole('table', { name: 'Deliveries' });
    const dead = within(table).getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.dead}`);
    await user.click(
      within(dead).getByRole('button', { name: /^Details of the asset\.status_changed/ }),
    );
    const drawer = await screen.findByRole('dialog', { name: 'Delivery details' });
    expect(await within(drawer).findByTestId('webhook-request-url')).toHaveTextContent(
      'POST https://helpdesk.example.com/hooks/asset-tracker',
    );
    const bodyText = within(drawer).getByTestId('webhook-request-body').textContent ?? '';
    expect(bodyText).toContain('\n  "type": "asset.status_changed"');
    expect(within(drawer).getByLabelText('Headers')).toHaveTextContent(/X-Signature: v1=/);
    expect(within(drawer).getByTestId('webhook-response-status')).toHaveTextContent('500');
    expect(within(drawer).getByText(/database unavailable/)).toBeVisible();
    const attempts = within(drawer).getByRole('list', { name: 'Attempts of this delivery' });
    expect(within(attempts).getAllByRole('listitem')).toHaveLength(8);
    await expectNoA11yViolations(document.body);

    const replay = vi.spyOn(webhooksApi, 'replay');
    await user.click(within(drawer).getByRole('button', { name: 'Send again' }));
    await waitFor(() =>
      expect(replay).toHaveBeenCalledWith(MOCK_WEBHOOK_IDS.helpdesk, MOCK_WEBHOOK_IDS.dead),
    );
    expect(
      await screen.findByText(/Sent again. The new delivery is at the top of the log/),
    ).toBeVisible();
    // the log reads again: the replay is its newest row, delivered
    await waitFor(() => {
      const rows = within(table).getAllByRole('row');
      expect(rows[1]).toHaveTextContent('asset.status_changed');
      expect(rows[1]).toHaveTextContent('Delivered');
    });
  });

  it('sends a test event and shows its result in the log', async () => {
    const user = userEvent.setup();
    openEndpoint(MOCK_WEBHOOK_IDS.helpdesk);
    const table = await screen.findByRole('table', { name: 'Deliveries' });
    await user.click(screen.getByRole('button', { name: 'Send test event' }));
    await waitFor(() => {
      const first = within(table).getAllByRole('row')[1]!;
      expect(first).toHaveTextContent('ping');
      expect(first).toHaveTextContent('Delivered');
    });
    await waitFor(() => expect(screen.getByTestId('webhook-failures')).toHaveTextContent('0'));
  });

  it('rotates the secret: 24 hours of overlap by default, then the new secret once', async () => {
    const user = userEvent.setup();
    const rotate = vi.spyOn(webhooksApi, 'rotateSecret');
    openEndpoint(MOCK_WEBHOOK_IDS.helpdesk);
    await fromMore(user, 'Rotate secret');
    const dialog = await screen.findByRole('dialog', { name: 'Rotate the signing secret?' });
    expect(
      within(dialog).getByRole('radio', { name: /Keep the old secret working/ }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Rotate secret' }));
    const done = await screen.findByRole('dialog', { name: 'New signing secret' });
    expect(rotate).toHaveBeenCalledWith(MOCK_WEBHOOK_IDS.helpdesk, 24);
    expect(within(done).getByTestId('webhook-secret').textContent).toMatch(SECRET);
    expect(within(done).getByTestId('webhook-overlap')).toHaveTextContent(
      /^Until .+, each request carries two signatures/,
    );
    await user.click(within(done).getByRole('button', { name: 'I have copied the secret' }));
    await waitFor(() =>
      expect(screen.getByTestId('webhook-secret-state')).toHaveTextContent(
        /The old secret also works until/,
      ),
    );

    // stop the old secret now
    await fromMore(user, 'Rotate secret');
    const again = await screen.findByRole('dialog', { name: 'Rotate the signing secret?' });
    await user.click(within(again).getByRole('radio', { name: /Stop the old secret now/ }));
    await user.click(within(again).getByRole('button', { name: 'Rotate secret' }));
    expect(
      await screen.findByText('The old secret stopped working now. Only the new secret is used.'),
    ).toBeVisible();
    expect(rotate).toHaveBeenLastCalledWith(MOCK_WEBHOOK_IDS.helpdesk, 0);
  });

  it('a paused endpoint says why, and Send again is disabled with the reason', async () => {
    const user = userEvent.setup();
    openEndpoint(MOCK_WEBHOOK_IDS.crm);
    expect(await screen.findByTestId('webhook-paused-banner')).toHaveTextContent(
      'We paused this endpoint because it failed again and again.',
    );
    expect(screen.getByRole('button', { name: 'Resume' })).toBeVisible();
    const table = await screen.findByRole('table', { name: 'Deliveries' });
    await user.click(within(table).getAllByRole('button', { name: /^Details of/ })[0]!);
    const drawer = await screen.findByRole('dialog', { name: 'Delivery details' });
    const replay = await within(drawer).findByRole('button', { name: 'Send again' });
    await waitFor(() => expect(replay).toBeDisabled());
    expect(replay).toHaveAccessibleDescription('Resume the endpoint to send deliveries again.');
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(screen.getByTestId('webhook-status')).toHaveTextContent('Active'));
    expect(screen.queryByTestId('webhook-paused-banner')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() =>
      expect(screen.getByTestId('webhook-status')).toHaveTextContent('Paused by you'),
    );
  });

  it('deletes an endpoint after a confirmation', async () => {
    const user = userEvent.setup();
    openEndpoint(MOCK_WEBHOOK_IDS.crm);
    await fromMore(user, 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete this endpoint?' });
    expect(dialog).toHaveTextContent('https://crm-down.example.net/webhooks/asset-tracker');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/settings/webhooks'));
    expect((await webhooksApi.list()).data.map((e) => e.id)).not.toContain(MOCK_WEBHOOK_IDS.crm);
  });

  it('shows Webhooks in the settings navigation only with webhook:manage, else the 403 screen', async () => {
    window.history.pushState({}, '', '/settings/webhooks');
    const admin = renderApp(<SettingsNav />);
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
    expect(await within(nav).findByRole('link', { name: 'Webhooks' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    admin.unmount();

    for (const email of [MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      window.history.pushState({}, '', `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.helpdesk}`);
      const view = renderApp(
        <>
          <SettingsNav />
          <SettingsGate>
            <p>secret page</p>
          </SettingsGate>
        </>,
      );
      expect(await screen.findByTestId('access-denied')).toBeVisible();
      expect(screen.queryByText('secret page')).not.toBeInTheDocument();
      const navigation = screen.getByRole('navigation', { name: 'Settings sections' });
      await waitFor(() =>
        expect(within(navigation).getAllByRole('link').length).toBeGreaterThan(0),
      );
      expect(within(navigation).queryByRole('link', { name: 'Webhooks' })).not.toBeInTheDocument();
      view.unmount();
    }
  });
});
