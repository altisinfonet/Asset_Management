import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { categoriesApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { renderApp, seedSession } from '@/test/render';
import { CategoriesScreen } from './categories-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('CategoriesScreen', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));
  afterEach(() => vi.restoreAllMocks());

  it('lists categories of every kind with their kind, and the field link only for asset ones', async () => {
    const { container } = renderApp(<CategoriesScreen />);
    const laptop = await screen.findByRole('row', { name: /Laptop/ });
    expect(within(laptop).getByText('Asset')).toBeVisible();
    // the custom field count links to the fields of the category
    expect(within(laptop).getByRole('link', { name: '2' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/settings\/fields\?category=/),
    );
    const chargers = screen.getByRole('row', { name: /Chargers/ });
    expect(within(chargers).getByText('Accessory')).toBeVisible();
    expect(within(chargers).queryByRole('link')).not.toBeInTheDocument();
    expect(
      within(chargers).getByText('Custom fields apply to asset categories only'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /Paper and supplies/ })).getByText('Consumable'),
    ).toBeVisible();
    // archived ones only with "Show archived"
    expect(screen.queryByRole('row', { name: /Old adapters/ })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('filters by kind', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesScreen />);
    await screen.findByRole('row', { name: /Laptop/ });
    await user.click(screen.getByRole('combobox', { name: 'Kind' }));
    await user.click(await screen.findByRole('option', { name: 'Consumable' }));
    expect(await screen.findByRole('row', { name: /Spare parts/ })).toBeVisible();
    expect(screen.queryByRole('row', { name: /Laptop/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /Chargers/ })).not.toBeInTheDocument();
  });

  it('creates an accessory category (no tag prefix), and editing never sends the kind', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(categoriesApi, 'create');
    const update = vi.spyOn(categoriesApi, 'update');
    renderApp(<CategoriesScreen />);
    await screen.findByRole('row', { name: /Laptop/ });
    await user.click(screen.getByRole('button', { name: 'New category' }));
    const dialog = await screen.findByRole('dialog', { name: 'New category' });
    expect(within(dialog).getByLabelText('Tag prefix (optional)')).toBeVisible();
    await user.click(within(dialog).getByRole('combobox', { name: /^Kind/ }));
    await user.click(await screen.findByRole('option', { name: 'Accessory' }));
    expect(within(dialog).queryByLabelText('Tag prefix (optional)')).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Name/), 'Headsets');
    await user.click(within(dialog).getByRole('button', { name: 'Create category' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0]).toEqual({
      name: 'Headsets',
      kind: 'accessory',
      description: null,
    });
    const row = await screen.findByRole('row', { name: /Headsets/ });
    expect(within(row).getByText('Accessory')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Edit Headsets' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit category' });
    expect(within(edit).getByRole('combobox', { name: /^Kind/ })).toBeDisabled();
    await user.type(within(edit).getByLabelText(/^Description/), 'For calls');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![1]).not.toHaveProperty('kind');
    expect(update.mock.calls[0]![1]).toMatchObject({ description: 'For calls' });
  });

  it('states the accessories that use an accessory category before archiving', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesScreen />);
    await user.click(await screen.findByRole('button', { name: 'Archive Chargers' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Chargers?' });
    expect(dialog).toHaveTextContent('cannot be chosen for new accessories');
    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      '4 accessories use this category. Move or archive them first.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('4 accessories');
  });

  it('archives an unused consumable category and restores it', async () => {
    const user = userEvent.setup();
    renderApp(<CategoriesScreen />);
    await user.click(await screen.findByRole('button', { name: 'Archive Spare parts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Spare parts?' });
    expect(await within(dialog).findByRole('status')).toHaveTextContent(
      'No consumables use this category.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Category archived.')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Spare parts/ })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Spare parts' }));
    expect(await screen.findByText('Category restored.')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Restore Spare parts' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Archive Spare parts' })).toBeVisible();
  });

  it('says why a restore is refused when a live category of the kind has the name', async () => {
    const user = userEvent.setup();
    await categoriesApi.create({ name: 'Old adapters', kind: 'accessory' });
    renderApp(<CategoriesScreen />);
    await screen.findByRole('row', { name: /Laptop/ });
    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Old adapters' }));
    expect(
      await screen.findByText(
        'A live accessory category already has this name. Rename one of them first.',
      ),
    ).toBeVisible();
  });

  it('hides the actions from someone who may only read', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<CategoriesScreen />);
    await screen.findByRole('row', { name: /Laptop/ });
    expect(screen.queryByRole('button', { name: 'New category' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument();
  });
});
