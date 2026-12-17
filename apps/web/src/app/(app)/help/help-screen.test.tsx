import { GUIDES, SUPPORT_EMAIL } from '@assettracker/schemas';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { resetSupportRequests, sentSupportRequests } from '@/mocks/help-handlers';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import {
  DEFAULT_SITE_URL,
  DOCS_URL,
  resolveDocsUrl,
  resolveSiteUrl,
  SITE_URL,
} from '@/lib/site-url';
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
    // every guide links to its page on the public website, in a new tab, and says so to screen readers
    const stocktake = screen.getByRole('link', { name: 'Run a stocktake (opens in a new tab)' });
    expect(stocktake).toHaveAttribute('href', `${SITE_URL}/help/11-stocktake/`);
    expect(stocktake).toHaveAttribute('target', '_blank');
    expect(stocktake).toHaveAttribute('rel', 'noopener noreferrer');
    const list = screen.getByTestId('help-guide-list');
    expect(list.querySelectorAll('a')).toHaveLength(GUIDES.length);
    expect(list.querySelector('a[href*="10-mobile-app-testing"]')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'All guides on the website (opens in a new tab)' }),
    ).toHaveAttribute('href', `${SITE_URL}/help/`);
    expect(screen.getByRole('radio', { name: 'Question' })).toBeChecked();
    // required: no marker; the read-only reply-to carries none either
    expect(screen.getByLabelText('Message')).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText('Your email address')).toHaveValue(MOCK_ACCOUNTS.owner);
    expect(screen.queryByText('(optional)')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Settings > Support access' })).toHaveAttribute(
      'href',
      '/settings/support-access',
    );
    // 0.8.5 (F-6): the Terms of Service and the Privacy policy on the website
    expect(screen.getByRole('heading', { name: 'Terms and privacy' })).toBeVisible();
    expect(screen.getByRole('link', { name: /^Terms of Service/ })).toHaveAttribute(
      'href',
      `${SITE_URL}/terms/`,
    );
    expect(screen.getByRole('link', { name: /^Privacy policy/ })).toHaveAttribute(
      'href',
      `${SITE_URL}/privacy/`,
    );
    await expectNoA11yViolations(container);
  });

  it('the website address: NEXT_PUBLIC_SITE_URL without a trailing slash, else the local site (port 3005)', () => {
    expect(SITE_URL).toBe(DEFAULT_SITE_URL);
    expect(DEFAULT_SITE_URL).toBe('http://localhost:3005');
    expect(resolveSiteUrl(' https://site.example/ ')).toBe('https://site.example');
    expect(resolveSiteUrl('')).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
  });

  it('the docs address: NEXT_PUBLIC_DOCS_URL without a trailing slash, else empty (the guides stay on the website)', () => {
    expect(DOCS_URL).toBe('');
    expect(resolveDocsUrl(' https://docs.site.example/ ')).toBe('https://docs.site.example');
    expect(resolveDocsUrl(undefined)).toBe('');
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
