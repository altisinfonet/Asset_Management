import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categoriesApi } from '@/lib/registry/api';
import { accessoriesApi } from '@/lib/stock/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { StockFormDialog } from './stock-form-dialog';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** The categories list answers none of `kind` (other kinds as usual). */
function noCategoriesOf(kind: 'accessory' | 'consumable') {
  server.use(
    http.get('/v1/categories', ({ request }) =>
      new URL(request.url).searchParams.get('kind') === kind
        ? HttpResponse.json({ data: [], page: { has_more: false, next_cursor: null } })
        : undefined,
    ),
  );
}

describe('StockFormDialog: New category', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('creates an accessory category from the form and selects it, without submitting the form', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderApp(<StockFormDialog open onOpenChange={() => {}} kind="accessory" onSaved={onSaved} />);
    const form = await screen.findByRole('dialog', { name: 'New accessory' });
    await user.type(within(form).getByRole('textbox', { name: /^Name/ }), 'Wireless mouse');
    await user.click(within(form).getByRole('button', { name: 'New category' }));

    const small = await screen.findByRole('dialog', { name: 'New accessory category' });
    await expectNoA11yViolations(small);
    await user.click(within(small).getByRole('button', { name: 'Create category' }));
    expect(await within(small).findByText('This field is required.')).toBeVisible();
    await user.type(within(small).getByLabelText(/^Name/), 'Mice');
    await user.click(within(small).getByRole('button', { name: 'Create category' }));
    expect(await screen.findByText('Category "Mice" added.')).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'New accessory category' }),
      ).not.toBeInTheDocument(),
    );
    // the outer form was not submitted, and now shows the new category as its choice
    expect(onSaved).not.toHaveBeenCalled();
    expect(within(form).getByRole('combobox', { name: /^Category/ })).toHaveTextContent('Mice');
    const created = (await categoriesApi.list({ kind: 'accessory', q: 'Mice' })).data;
    expect(created).toHaveLength(1);

    await user.click(within(form).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [mouse] = (await accessoriesApi.list({ q: 'Wireless mouse' })).data;
    expect(mouse!.category_id).toBe(created[0]!.id);
  });

  it('creates a consumable category of the consumable kind', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(categoriesApi, 'create');
    renderApp(<StockFormDialog open onOpenChange={() => {}} kind="consumable" />);
    const form = await screen.findByRole('dialog', { name: 'New consumable' });
    await user.click(await within(form).findByRole('button', { name: 'New category' }));
    const small = await screen.findByRole('dialog', { name: 'New consumable category' });
    await user.type(within(small).getByLabelText(/^Name/), 'Batteries');
    await user.click(within(small).getByRole('button', { name: 'Create category' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Batteries',
        kind: 'consumable',
        description: null,
      }),
    );
    create.mockRestore();
  });

  it('with no categories of the kind, says how to create one and links to the settings', async () => {
    noCategoriesOf('accessory');
    renderApp(<StockFormDialog open onOpenChange={() => {}} kind="accessory" />);
    const form = await screen.findByRole('dialog', { name: 'New accessory' });
    expect(
      await within(form).findByText(/No accessory categories yet\. Create one with New category/),
    ).toBeVisible();
    const link = within(form).getByRole('link', { name: 'Settings > Categories' });
    expect(link).toHaveAttribute('href', '/settings/categories');
    // one sentence with the link inside it
    expect(link.parentElement).toHaveTextContent(
      'No accessory categories yet. Create one with New category, or under Settings > Categories.',
    );
  });

  it('is hidden from someone who may not manage the catalogue, whose hint asks an administrator', async () => {
    noCategoriesOf('consumable');
    // a location administrator manages stock but not the catalogue
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    renderApp(<StockFormDialog open onOpenChange={() => {}} kind="consumable" />);
    const form = await screen.findByRole('dialog', { name: 'New consumable' });
    expect(
      await within(form).findByText(
        'No consumable categories yet. Ask an administrator to add one under Settings > Categories.',
      ),
    ).toBeVisible();
    expect(within(form).queryByRole('button', { name: 'New category' })).not.toBeInTheDocument();
    expect(within(form).queryByRole('link')).not.toBeInTheDocument();
  });
});
