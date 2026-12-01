import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsSectionScreen } from '@/app/(app)/settings/settings-section';
import { MobileAppConnect } from './mobile-app-connect';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** M3-MOB-03 (ED-44): the setup QR of Settings > Organisation. */
describe('Connect the mobile app', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('is on Settings > Organisation with this page’s address and the organisation, no secret', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="organisation" />);
    expect(await screen.findByRole('heading', { name: 'Connect the mobile app' })).toBeVisible();
    const link = await screen.findByTestId('mobile-setup-link');
    const origin = window.location.origin;
    expect(link).toHaveTextContent(
      `assettracker://setup?server=${encodeURIComponent(origin)}&tenant=acme`,
    );
    expect(await screen.findByTestId('mobile-setup-qr')).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/png;base64,/),
    );
    expect(screen.getByLabelText(/^Server address the phones use/)).toHaveValue(origin);
    await expectNoA11yViolations(container);
  });

  it('takes another address (a LAN address in development) and can leave the organisation out', async () => {
    const user = userEvent.setup();
    renderApp(<MobileAppConnect slug="acme" defaultServer="https://assets.example.org" />);
    const field = await screen.findByLabelText(/^Server address the phones use/);
    expect(await screen.findByTestId('mobile-setup-link')).toHaveTextContent(
      'assettracker://setup?server=https%3A%2F%2Fassets.example.org&tenant=acme',
    );
    expect(screen.queryByText(/Plain http:\/\/ works only/)).not.toBeInTheDocument();

    await user.clear(field);
    await user.type(field, 'http://192.168.1.101:3000/');
    await waitFor(() =>
      expect(screen.getByTestId('mobile-setup-link')).toHaveTextContent(
        'assettracker://setup?server=http%3A%2F%2F192.168.1.101%3A3000&tenant=acme',
      ),
    );
    expect(screen.getByText(/Plain http:\/\/ works only with Expo Go/)).toBeVisible();

    await user.click(
      screen.getByRole('checkbox', { name: /Preselect this organisation \(acme\)/ }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('mobile-setup-link')).toHaveTextContent(
        'assettracker://setup?server=http%3A%2F%2F192.168.1.101%3A3000',
      ),
    );
    expect(screen.getByTestId('mobile-setup-link').textContent).not.toContain('tenant=');
  });

  it('an address that is not a web address shows an error and no code', async () => {
    const user = userEvent.setup();
    renderApp(<MobileAppConnect slug="acme" defaultServer="https://assets.example.org" />);
    const field = await screen.findByLabelText(/^Server address the phones use/);
    await user.clear(field);
    await user.type(field, 'ftp://nope');
    expect(
      await screen.findByText('Enter a web address such as https://assets.example.org.'),
    ).toBeVisible();
    expect(screen.queryByTestId('mobile-setup-qr')).not.toBeInTheDocument();
  });
});
