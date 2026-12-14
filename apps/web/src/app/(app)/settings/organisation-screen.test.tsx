import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filesSettingsApi } from '@/lib/files/api';
import { organisationSettingsApi } from '@/lib/onboarding/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const MB = 1024 * 1024;

describe('Settings > Organisation', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('is a real page: the organisation, the check-out defaults and the file settings', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="organisation" />);
    expect(await screen.findByRole('heading', { name: 'Organisation' })).toBeVisible();
    expect(screen.queryByText(/not built yet/)).not.toBeInTheDocument();
    // an organisation-wide Administrator changes the name and currency here (M4-TOPS-03)
    expect(await screen.findByLabelText('Organisation name')).toHaveValue('Acme Schools');
    expect(screen.getByRole('combobox', { name: /^Currency/ })).toHaveTextContent(/^USD/);
    expect(await screen.findByRole('heading', { name: 'Check-out defaults' })).toBeVisible();
    expect(await screen.findByLabelText(/^Largest upload \(MB\)/)).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('saves the file settings and checks the cap against the plan first', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="organisation" />);
    const cap = await screen.findByLabelText(/^Largest upload \(MB\)/);
    const tier = Math.floor((await filesSettingsApi.get()).tier_max_upload_bytes! / MB);
    await user.clear(cap);
    await user.type(cap, String(tier + 1));
    await user.click(screen.getByRole('button', { name: 'Save file settings' }));
    expect(await screen.findByText(`Enter a whole number from 1 to ${tier}.`)).toBeVisible();
    await user.clear(cap);
    await user.type(cap, '5');
    await user.click(
      screen.getByRole('checkbox', {
        name: 'Remove location and camera data (EXIF) from uploaded photos',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Save file settings' }));
    expect(await screen.findByText('File settings saved')).toBeVisible();
    await waitFor(async () => expect((await filesSettingsApi.get()).max_upload_bytes).toBe(5 * MB));
  });

  it('an Administrator renames the organisation; an empty name is refused before it is sent', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="organisation" />);
    const name = await screen.findByLabelText('Organisation name');
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter the name of your organisation.')).toBeVisible();
    await user.type(name, 'Acme Academy');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value.name).toBe('Acme Academy'),
    );
  });

  it('an Administrator picks the time zone from a searchable list (ED-84)', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<SettingsSectionScreen section="organisation" />);
    const zone = await screen.findByRole('combobox', { name: /^Time zone/ });
    await waitFor(() => expect(zone).toHaveValue('(UTC+05:30) Asia/Kolkata'));
    expect(
      screen.getByText(/daily reminder emails, which arrive at about 08:00 there/),
    ).toBeVisible();
    await expectNoA11yViolations(container);
    await user.clear(zone);
    await user.type(zone, 'new_york');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^\(UTC-0[45]:00\) America\/New_York$/),
    ]);
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value.time_zone).toBe('America/New_York'),
    );
  });

  it('the API refuses a name that is not a time zone (422 at /time_zone)', async () => {
    const current = await organisationSettingsApi.get();
    await expect(
      organisationSettingsApi.put(
        { ...current.value, time_zone: 'Mars/Olympus_Mons' },
        current.etag,
      ),
    ).rejects.toMatchObject({ status: 422 });
    const saved = await organisationSettingsApi.put(
      { ...current.value, time_zone: 'Asia/Calcutta' },
      current.etag,
    );
    expect(saved.value.time_zone).toBe('Asia/Kolkata');
  });

  it('a role that only reads the catalogue sees the values without save buttons', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<SettingsSectionScreen section="organisation" />);
    expect(await screen.findByTestId('org-name')).toBeVisible();
    expect(screen.queryByLabelText('Organisation name')).not.toBeInTheDocument();
    expect(await screen.findByTestId('org-time-zone-value')).toHaveTextContent('Asia/Kolkata');
    await screen.findByLabelText(/^Largest upload \(MB\)/);
    expect(screen.queryByRole('button', { name: 'Save file settings' })).not.toBeInTheDocument();
  });
});
