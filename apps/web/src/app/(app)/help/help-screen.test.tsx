import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { resetSupportRequests, sentSupportRequests } from '@/mocks/help-handlers';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { HelpScreen } from './help-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const MESSAGE = 'Labels print blank on our Brother printer since this morning.';

describe('Help and support (M6-TOPS-06, ED-83)', () => {
  beforeEach(() => {
    resetRouter();
    resetMockState();
    resetSupportRequests();
    window.localStorage.clear();
  });

  it('shows the support address, the guides, the form and the Administrator link', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const { container } = renderApp(<HelpScreen />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Help and support' }),
    ).toBeVisible();
    const mail = screen.getByRole('link', { name: SUPPORT_EMAIL });
    expect(mail).toHaveAttribute('href', `mailto:${SUPPORT_EMAIL}`);
    expect(screen.getByText('Run a stocktake')).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Question' })).toBeChecked();
    // required: no marker; the read-only reply-to carries none either
    expect(screen.getByLabelText('Message')).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText('You may reply to')).toHaveValue(MOCK_ACCOUNTS.owner);
    expect(screen.queryByText('(optional)')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Settings > Support access' })).toHaveAttribute(
      'href',
      '/settings/support-access',
    );
    await expectNoA11yViolations(container);
  });

  it('tells a person who is not an Administrator to ask their Administrator', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<HelpScreen />);
    expect(await screen.findByText(/ask your Administrator/)).toBeVisible();
    expect(screen.queryByRole('link', { name: /Support access/ })).toBeNull();
  });

  it('refuses a message shorter than 10 characters without sending it', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const user = userEvent.setup();
    renderApp(<HelpScreen />);
    await user.type(await screen.findByLabelText('Message'), 'Help me');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Write at least 10 characters.')).toBeVisible();
    expect(screen.getByLabelText('Message')).toHaveAttribute('aria-invalid', 'true');
    expect(sentSupportRequests()).toHaveLength(0);
  });

  it('sends the message and shows the reference and "We reply by email"', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const user = userEvent.setup();
    const { container } = renderApp(<HelpScreen />);
    await user.click(await screen.findByRole('radio', { name: 'Something is not working' }));
    await user.type(screen.getByLabelText('Message'), MESSAGE);
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    const sent = await screen.findByTestId('help-sent');
    const [request] = sentSupportRequests();
    expect(request).toMatchObject({ category: 'problem', message: MESSAGE, app_version: 'web' });
    expect(sent).toHaveTextContent(`We received your message ${request!.reference}`);
    expect(sent).toHaveTextContent(`We reply by email to ${MOCK_ACCOUNTS.owner}`);
    expect(await screen.findAllByText(`Message sent: ${request!.reference}`)).not.toHaveLength(0);
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Send another message' }));
    expect(screen.getByLabelText('Message')).toHaveValue('');
  });

  it('says so after five messages in an hour (429)', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const user = userEvent.setup();
    renderApp(<HelpScreen />);
    for (let i = 0; i < 6; i++) {
      await user.type(await screen.findByLabelText('Message'), `${MESSAGE} ${i}`);
      await user.click(screen.getByRole('button', { name: 'Send message' }));
      if (i < 5) {
        await user.click(await screen.findByRole('button', { name: 'Send another message' }));
      }
    }
    await waitFor(() =>
      expect(screen.getByText(/You have sent several messages in the last hour/)).toBeVisible(),
    );
    expect(sentSupportRequests()).toHaveLength(5);
  });
});
