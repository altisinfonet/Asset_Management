import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LicenseSeatsCard } from '@/components/licenses/license-seats-card';
import { ExpiryAlertSettings } from '@/components/licenses/expiry-alert-settings';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { MOCK_LICENSE_IDS, licenseData } from '@/mocks/license-handlers';
import { registry } from '@/mocks/registry-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { LicensesScreen } from './licenses-screen';
import { LicenseView } from './view/license-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const openLicense = (id: string) => window.history.pushState({}, '', `/licenses/view?id=${id}`);

describe('LicensesScreen', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('lists licences with seats, expiry badges and the key state, no axe violations', async () => {
    const { container } = renderApp(<LicensesScreen />);
    const anti = await screen.findByRole('row', { name: /Endpoint antivirus/ });
    expect(anti).toHaveTextContent('2 of 1');
    expect(anti).toHaveTextContent('Over-assigned');
    expect(screen.getByRole('row', { name: /Adobe Creative Cloud/ })).toHaveTextContent(
      'Expiring soon',
    );
    expect(screen.getByRole('row', { name: /Zoom Pro/ })).toHaveTextContent('Expired');
    expect(screen.getByRole('row', { name: /Microsoft 365/ })).toHaveTextContent('Key stored');
    expect(container.textContent).not.toContain('M365-ACME');
    await expectNoA11yViolations(container);
  });

  it('filters over-assigned licences and clears the filters', async () => {
    const user = userEvent.setup();
    renderApp(<LicensesScreen />);
    await screen.findByRole('row', { name: /Zoom Pro/ });
    await user.click(screen.getByRole('checkbox', { name: 'Over-assigned only' }));
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Zoom Pro/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('row', { name: /Endpoint antivirus/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('row', { name: /Zoom Pro/ })).toBeVisible();
  });

  it('shows the publisher and filters by it (B.64)', async () => {
    const user = userEvent.setup();
    renderApp(<LicensesScreen />);
    expect(await screen.findByRole('columnheader', { name: 'Publisher' })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('row', { name: /Microsoft 365/ })).toHaveTextContent('Dell'),
    );
    await user.click(screen.getByRole('combobox', { name: 'Publisher' }));
    await user.click(screen.getByRole('option', { name: 'Dell' }));
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Zoom Pro/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('row', { name: /Microsoft 365/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('row', { name: /Zoom Pro/ })).toBeVisible();
  });

  it('offers no "New licence" to a viewer', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<LicensesScreen />);
    await screen.findByRole('row', { name: /Zoom Pro/ });
    expect(screen.queryByRole('button', { name: 'New licence' })).not.toBeInTheDocument();
  });
});

describe('LicenseView', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('shows the seat count and reveals the key on request (recorded)', async () => {
    const user = userEvent.setup();
    openLicense(MOCK_LICENSE_IDS.office);
    const { container } = renderApp(<LicenseView />);
    expect(await screen.findByTestId('license-seat-summary')).toHaveTextContent(
      '3 of 25 seats used',
    );
    expect(screen.queryByTestId('license-key')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show key' }));
    expect(await screen.findByTestId('license-key')).toHaveTextContent('M365-ACME-7Q4K-PL2X-99ZT');
    expect(screen.getByText('This was recorded in the audit log.')).toBeVisible();
    expect(licenseData().reveals).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Hide key' }));
    expect(screen.queryByTestId('license-key')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('warns about an over-assigned licence', async () => {
    openLicense(MOCK_LICENSE_IDS.antivirus);
    renderApp(<LicenseView />);
    expect(await screen.findByTestId('over-assigned-banner')).toHaveTextContent(
      '2 seats are in use but the licence has only 1. Free 1 seat: no new seat can be given until then.',
    );
    // singular and plural by the numbers (B.64: "Free 1 seat(s)", "All 1 seats")
    expect(screen.getByTestId('license-seat-summary')).toHaveTextContent('2 of 1 seat used');
  });

  it('frees a seat; it moves to the history', async () => {
    const user = userEvent.setup();
    openLicense(MOCK_LICENSE_IDS.adobe);
    renderApp(<LicenseView />);
    const p1 = registry().people.filter((p) => !p.archived_at && p.status === 'active')[0]!;
    await user.click(
      await screen.findByRole('button', { name: `Free seat of ${p1.display_name}` }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Free seat' }));
    await waitFor(() => expect(screen.getByText('No seat is in use.')).toBeVisible());
    await user.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findAllByText('Freed')).not.toHaveLength(0);
  });

  it('hides "Show key" and the seat actions from a viewer', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    openLicense(MOCK_LICENSE_IDS.office);
    renderApp(<LicenseView />);
    await screen.findByTestId('license-seat-summary');
    expect(screen.queryByRole('button', { name: 'Show key' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign seat' })).not.toBeInTheDocument();
    expect(screen.getByText('Key stored')).toBeVisible();
  });
});

describe('licence cards and settings', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('lists the licences an asset holds', async () => {
    const asset = registry().assets.find((a) => !a.archived_at)!;
    renderApp(<LicenseSeatsCard holder="asset" id={asset.id} />);
    const card = await screen.findByTestId('license-seats-card');
    expect(await within(card).findByRole('link', { name: 'Microsoft 365 Business' })).toBeVisible();
    expect(within(card).getByRole('link', { name: 'Endpoint antivirus' })).toBeVisible();
  });

  it('edits the expiry alert lead times and refuses a bad list', async () => {
    const user = userEvent.setup();
    renderApp(<ExpiryAlertSettings />);
    const field = await screen.findByRole('textbox', {
      name: 'Licence alerts (days before) (optional)',
    });
    await waitFor(() => expect(field).toHaveValue('60, 30, 7'));
    await user.clear(field);
    await user.type(field, '400');
    await user.click(screen.getByRole('button', { name: 'Save alert settings' }));
    expect(await screen.findByText(/Up to 5 different whole numbers/)).toBeVisible();
    await user.clear(field);
    await user.type(field, '90, 14');
    await user.click(screen.getByRole('button', { name: 'Save alert settings' }));
    await waitFor(() => expect(licenseData().settings.license_days).toEqual([90, 14]));
  });
});
