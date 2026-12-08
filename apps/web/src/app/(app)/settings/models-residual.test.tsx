import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { modelsApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { registry } from '@/mocks/registry-state';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ModelsScreen } from './catalog-screens';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('ModelsScreen: residual value (M5-RPT-04)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('sets the residual percent of a model, refusing more than 100 or three decimals', async () => {
    const user = userEvent.setup();
    renderApp(<ModelsScreen />);
    await user.click(await screen.findByRole('button', { name: 'Edit Latitude 5440' }));
    const form = await screen.findByRole('dialog', { name: 'Edit model' });
    const field = within(form).getByLabelText(/^Residual value/);
    await user.type(field, '120');
    await user.click(within(form).getByRole('button', { name: /^Save/ }));
    expect(
      await within(form).findByText('Enter a number from 0 to 100 with at most two decimals.'),
    ).toBeVisible();

    await user.clear(field);
    await user.type(field, '12.5');
    await user.click(within(form).getByRole('button', { name: /^Save/ }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit model' })).not.toBeInTheDocument(),
    );
    const id = registry().models.find((m) => m.name === 'Latitude 5440')!.id;
    expect((await modelsApi.get(id)).value.residual_percent).toBe(12.5);
    expect(await screen.findByRole('row', { name: /Latitude 5440/ })).toHaveTextContent('12.5%');
  });
});
