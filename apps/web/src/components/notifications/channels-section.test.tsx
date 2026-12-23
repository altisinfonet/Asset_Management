import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ChannelsSection } from './channels-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

// built from obviously fake parts: no link in the tests looks like a real one
const slackLink = ['https:/', 'hooks.slack.com', 'services', 'FAKE', 'FAKE', 'fake'].join('/');
const retiredLink = ['https:/', 'fake.webhook.office.com', 'FAKE'].join('/');

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Add a channel' }));
  return screen.findByRole('dialog', { name: 'Add a channel' });
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  label: RegExp,
  text: string,
) {
  await user.click(within(dialog).getByLabelText(label));
  await user.paste(text);
}

describe('Settings > Notifications, Channels (V1.1-3)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('lists the channels with the end of their link, with no axe violations', async () => {
    const { container } = renderApp(<ChannelsSection />);
    const list = await screen.findByRole('list', { name: 'Channels' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const [it, library] = within(list).getAllByRole('listitem');
    expect(it).toHaveTextContent('IT team');
    expect(it).toHaveTextContent('Slack');
    expect(it!.textContent).toMatch(/…\w{4}/);
    expect(it).toHaveTextContent('Active');
    expect(library).toHaveTextContent('Paused after failures');
    await expectNoA11yViolations(container);
  });

  it('shows the refusal of a retired connector link under the link field', async () => {
    const user = userEvent.setup();
    renderApp(<ChannelsSection />);
    const dialog = await openAdd(user);
    await fill(user, dialog, /^Name/, 'Old');
    await user.click(within(dialog).getByRole('radio', { name: 'Microsoft Teams' }));
    await fill(user, dialog, /^Link/, retiredLink);
    await user.click(within(dialog).getByRole('button', { name: 'Add channel' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/^Link/)).toHaveAccessibleDescription(
        /Microsoft has retired these connector links/,
      ),
    );
  });

  it('sends a test of the pasted link and says it arrived', async () => {
    const user = userEvent.setup();
    renderApp(<ChannelsSection />);
    const dialog = await openAdd(user);
    expect(within(dialog).getByLabelText(/^Link/)).toHaveAttribute('type', 'password');
    await fill(user, dialog, /^Link/, slackLink);
    await user.click(within(dialog).getByRole('button', { name: 'Send a test' }));
    expect(await within(dialog).findByText('It arrived.')).toBeVisible();
  });

  it('sends only the ticked alerts', async () => {
    const user = userEvent.setup();
    let sent: { types?: string[] } = {};
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/v1/notification-channels'))
        void request
          .clone()
          .json()
          .then((body) => (sent = body as typeof sent));
    });
    renderApp(<ChannelsSection />);
    const dialog = await openAdd(user);
    await fill(user, dialog, /^Name/, 'Ops');
    await fill(user, dialog, /^Link/, slackLink);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Loan overdue' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add channel' }));
    await waitFor(() => expect(sent.types).toHaveLength(7));
    expect(sent.types).not.toContain('loan.overdue');
    expect(await screen.findByText('Ops')).toBeVisible();
    server.events.removeAllListeners();
  });

  it('keeps the link when editing with the field empty, and tests the saved one', async () => {
    const user = userEvent.setup();
    let patched: Record<string, unknown> | undefined;
    let tested = '';
    server.events.on('request:start', ({ request }) => {
      if (request.url.endsWith('/test')) tested = new URL(request.url).pathname;
      if (request.method === 'PATCH')
        void request
          .clone()
          .json()
          .then((body) => (patched = body as Record<string, unknown>));
    });
    renderApp(<ChannelsSection />);
    await user.click(await screen.findByRole('button', { name: 'Edit IT team' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit channel' });
    expect(within(dialog).getByLabelText(/^Link/)).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Send a test' }));
    expect(await within(dialog).findByText('It arrived.')).toBeVisible();
    expect(tested).toMatch(/\/v1\/notification-channels\/[^/]+\/test$/);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patched).toBeDefined());
    expect(patched).not.toHaveProperty('url');
    server.events.removeAllListeners();
  });

  it('shows the API message of a failed test', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('/v1/notification-channels/test', () =>
        HttpResponse.json({ ok: false, status: 404, message: 'The app answered HTTP 404.' }),
      ),
    );
    renderApp(<ChannelsSection />);
    const dialog = await openAdd(user);
    await fill(user, dialog, /^Link/, slackLink);
    await user.click(within(dialog).getByRole('button', { name: 'Send a test' }));
    expect(await within(dialog).findByText('The app answered HTTP 404.')).toBeVisible();
  });

  it('on Free shows the upgrade note, no Add, and only Pause and Delete', async () => {
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan: { key: 'free' } }));
    renderApp(<ChannelsSection />);
    expect(
      await screen.findByText(
        'Slack and Microsoft Teams alerts are on the Starter plan and higher',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute(
      'href',
      '/settings/plan',
    );
    expect(await screen.findByRole('button', { name: 'Pause IT team' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Delete Library' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add a channel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resume / })).not.toBeInTheDocument();
  });
});
