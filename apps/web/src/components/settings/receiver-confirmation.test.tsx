import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { custodySettingsApi } from '@/lib/loaners/api';
import { categoriesApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { CustodyDefaults } from './custody-defaults';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('Ask the receiver to confirm', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('saves the mode and the categories with the other defaults', async () => {
    const category = (await categoriesApi.list({ kind: 'asset', sort: ['name'] })).data[0]!;
    const user = userEvent.setup();
    const view = renderApp(<CustodyDefaults />);

    expect(await screen.findByRole('radio', { name: 'Off' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'For these categories' }));
    await user.click(screen.getByRole('button', { name: 'Save defaults' }));
    expect(await screen.findByText('Choose at least one category.')).toBeVisible();

    await user.click(await screen.findByRole('checkbox', { name: category.name }));
    await expectNoA11yViolations(view.container);
    await user.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(async () =>
      expect((await custodySettingsApi.get()).value).toMatchObject({
        loan_reminder_days: 2,
        receiver_confirmation: { mode: 'categories', category_ids: [category.id] },
      }),
    );
  });

  it('drops archived or unknown category ids before saving', async () => {
    const category = (await categoriesApi.list({ kind: 'asset', sort: ['name'] })).data[0]!;
    const { value } = await custodySettingsApi.get();
    server.use(
      http.get(
        '*/v1/settings/custody',
        () =>
          Response.json(
            {
              ...value,
              receiver_confirmation: {
                mode: 'categories',
                category_ids: [category.id, '0190a6b2-0000-7000-8000-00000000dead'],
              },
            },
            { headers: { ETag: '"1"' } },
          ),
        { once: true },
      ),
    );
    const bodies: unknown[] = [];
    server.use(
      http.put('*/v1/settings/custody', async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderApp(<CustodyDefaults />);
    expect(await screen.findByRole('checkbox', { name: category.name })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Save defaults' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      receiver_confirmation: { mode: 'categories', category_ids: [category.id] },
    });
  });

  it('is read-only without catalog:manage', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<CustodyDefaults />);
    expect(await screen.findByRole('radio', { name: 'Off' })).toBeDisabled();
  });
});
