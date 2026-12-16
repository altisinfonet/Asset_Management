import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupCard } from '@/components/onboarding/setup-card';
import { onboardingApi } from '@/lib/onboarding/api';
import { MOCK_ACCOUNTS, MOCK_FRESH_TENANT } from '@/mocks/fixtures';
import { updateState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const OWNER = 'olivia.owner@example.org';

/** The first owner of a brand-new organisation (what accepting the operator's invitation gives). */
function seedFreshOwner() {
  updateState((state) => {
    state.users[OWNER] = {
      id: 'user-fresh-owner',
      email: OWNER,
      display_name: 'Olivia Owner',
      role: 'tenant_admin',
      permissions: ['*'],
      mfa: false,
      tenantName: MOCK_FRESH_TENANT,
    };
  });
  seedSession(OWNER);
}

const step = (key: string) => screen.getByTestId(`setup-step-${key}`);

describe('Settings > Set-up guide (M4-TOPS-03)', () => {
  beforeEach(() => {
    resetRouter();
    seedFreshOwner();
  });

  it('shows five steps, records the first opening, and every step can be skipped', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<SettingsSectionScreen section="setup" />);
    expect(await screen.findByRole('heading', { name: 'Set-up guide' })).toBeVisible();
    const list = await screen.findByRole('list', { name: 'Set-up steps' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByTestId('setup-progress')).toHaveTextContent('0 of 5 steps finished');
    // opening the guide is recorded once (started_at)
    await waitFor(async () => expect((await onboardingApi.get()).started_at).not.toBeNull());
    await expectNoA11yViolations(container);

    // the first step is open: the organisation's name, with Skip
    expect(await within(step('details')).findByLabelText('Organisation name')).toHaveValue(
      MOCK_FRESH_TENANT,
    );
    // ED-84: and its time zone
    await waitFor(() =>
      expect(
        within(step('details')).getByRole('combobox', { name: /^Organisation time zone/ }),
      ).toHaveValue('(UTC+05:30) Asia/Kolkata'),
    );
    for (const key of ['details', 'currency', 'team', 'import', 'labels']) {
      await user.click(await within(step(key)).findByRole('button', { name: 'Skip this step' }));
      await waitFor(() => expect(within(step(key)).getByText('Skipped')).toBeVisible());
    }
    expect(await screen.findByText('Your organisation is set up')).toBeVisible();
    expect(screen.getByTestId('setup-progress')).toHaveTextContent('5 of 5 steps finished');
    expect((await onboardingApi.get()).status).toBe('completed');
  });

  it('saves the name and the currency through the organisation settings, then marks the steps done', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="setup" />);
    const name = await within(await screen.findByTestId('setup-step-details')).findByLabelText(
      'Organisation name',
    );
    await user.clear(name);
    await user.type(name, 'Riverside Primary');
    await user.click(within(step('details')).getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(within(step('details')).getByText('Done')).toBeVisible());
    // the currency step opens next
    await user.click(
      await within(step('currency')).findByRole('button', { name: 'Save and continue' }),
    );
    await waitFor(() => expect(within(step('currency')).getByText('Done')).toBeVisible());
    const guide = await onboardingApi.get();
    expect(guide.steps.slice(0, 2).map((s) => s.state)).toEqual(['done', 'done']);
    expect(guide.status).toBe('open');
  });

  it('a finished step goes back on the list; Hide and Show move the guide off and back on the dashboard', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="setup" />);
    await user.click(
      await within(await screen.findByTestId('setup-step-details')).findByRole('button', {
        name: 'Skip this step',
      }),
    );
    await user.click(within(step('details')).getByRole('button', { name: /Organisation details/ }));
    await user.click(
      await within(step('details')).findByRole('button', { name: 'Put back on the list' }),
    );
    await waitFor(() => expect(within(step('details')).getByText('To do')).toBeVisible());

    await user.click(screen.getByRole('button', { name: 'Hide the guide' }));
    expect(
      await screen.findByText('The set-up guide is hidden from your dashboard.'),
    ).toBeVisible();
    expect((await onboardingApi.get()).status).toBe('dismissed');
    await user.click(screen.getByRole('button', { name: 'Show it on the dashboard again' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Hide the guide' })).toBeVisible(),
    );
    expect((await onboardingApi.get()).status).toBe('open');
  });
});

describe('the set-up card on the dashboard', () => {
  beforeEach(() => resetRouter());

  it('takes a fresh organisation’s administrator to the guide the first time', async () => {
    seedFreshOwner();
    renderApp(<SetupCard />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/settings/setup'));
  });

  it('then shows the progress with Continue and Hide; Hide removes it', async () => {
    seedFreshOwner();
    await onboardingApi.start();
    await onboardingApi.setStep('details', 'done');
    const user = userEvent.setup();
    const { container } = renderApp(<SetupCard />);
    const card = await screen.findByTestId('setup-card');
    expect(within(card).getByText(`Finish setting up ${MOCK_FRESH_TENANT}`)).toBeVisible();
    expect(within(card).getByText('1 of 5 steps finished')).toBeVisible();
    expect(within(card).getByRole('link', { name: 'Continue set-up' })).toHaveAttribute(
      'href',
      '/settings/setup',
    );
    expect(router.replace).not.toHaveBeenCalled();
    await expectNoA11yViolations(container);
    await user.click(within(card).getByRole('button', { name: 'Hide the set-up guide' }));
    await waitFor(() => expect(screen.queryByTestId('setup-card')).not.toBeInTheDocument());
    expect((await onboardingApi.get()).status).toBe('dismissed');
  });

  it('never shows for an organisation that is already set up, nor for other roles', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const first = renderApp(<SetupCard />);
    await waitFor(async () => expect((await onboardingApi.get()).status).toBe('not_offered'));
    expect(screen.queryByTestId('setup-card')).not.toBeInTheDocument();
    first.unmount();

    for (const email of [MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      const view = renderApp(<SetupCard />);
      await expect(onboardingApi.get()).rejects.toBeTruthy();
      expect(screen.queryByTestId('setup-card')).not.toBeInTheDocument();
      view.unmount();
    }
    expect(router.replace).not.toHaveBeenCalled();
  });
});
