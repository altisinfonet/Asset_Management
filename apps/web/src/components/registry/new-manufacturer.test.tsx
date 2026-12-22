import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelsScreen } from '@/app/(app)/settings/catalog-screens';
import { LicenseFormDialog } from '@/components/licenses/license-form-dialog';
import { licensesApi } from '@/lib/licenses/api';
import { manufacturersApi, modelsApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('LicenseFormDialog: New publisher', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('creates a publisher from the form and selects it, without submitting the form', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderApp(<LicenseFormDialog open onOpenChange={() => {}} onSaved={onSaved} />);
    const form = await screen.findByRole('dialog', { name: 'New licence' });
    await user.type(within(form).getByRole('textbox', { name: /^Product/ }), 'Figma Professional');
    await user.click(within(form).getByRole('button', { name: 'New publisher' }));

    const small = await screen.findByRole('dialog', { name: 'New publisher' });
    expect(small).toHaveTextContent('Publishers are kept in Settings > Manufacturers.');
    await expectNoA11yViolations(small);
    await user.click(within(small).getByRole('button', { name: 'Create publisher' }));
    expect(await within(small).findByText('This field is required.')).toBeVisible();
    await user.type(within(small).getByLabelText(/^Name/), 'Figma');
    await user.click(within(small).getByRole('button', { name: 'Create publisher' }));
    expect(await screen.findByText('Publisher "Figma" added.')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New publisher' })).not.toBeInTheDocument(),
    );
    // the outer form was not submitted, shows the new publisher, and the field has the focus
    expect(onSaved).not.toHaveBeenCalled();
    const publisher = within(form).getByRole('combobox', { name: /^Publisher/ });
    expect(publisher).toHaveTextContent('Figma');
    await waitFor(() => expect(publisher).toHaveFocus());
    const created = (await manufacturersApi.list({ q: 'Figma' })).data;
    expect(created).toHaveLength(1);

    await user.click(within(form).getByRole('button', { name: 'Create licence' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const saved = (await licensesApi.get(onSaved.mock.calls[0]![0] as string)).value;
    expect(saved.manufacturer_id).toBe(created[0]!.id);
  });

  it('shows the uniqueness error on the name of a publisher that already exists', async () => {
    const user = userEvent.setup();
    renderApp(<LicenseFormDialog open onOpenChange={() => {}} />);
    const form = await screen.findByRole('dialog', { name: 'New licence' });
    await user.click(await within(form).findByRole('button', { name: 'New publisher' }));
    const small = await screen.findByRole('dialog', { name: 'New publisher' });
    await user.type(within(small).getByLabelText(/^Name/), 'dell');
    await user.click(within(small).getByRole('button', { name: 'Create publisher' }));
    const name = within(small).getByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
    expect(small).toHaveTextContent(/already/i);
    // the small dialog stays open, so the name can be corrected
    expect(screen.getByRole('dialog', { name: 'New publisher' })).toBeVisible();
  });

  it('is hidden from someone who may not manage the catalogue', async () => {
    // without `catalog:manage` (a location administrator: the catalogue is organisation-wide)
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    renderApp(<LicenseFormDialog open onOpenChange={() => {}} />);
    const form = await screen.findByRole('dialog', { name: 'New licence' });
    expect(within(form).getByRole('combobox', { name: /^Publisher/ })).toBeVisible();
    expect(within(form).queryByRole('button', { name: 'New publisher' })).not.toBeInTheDocument();
  });
});

describe('Settings, Models: New manufacturer', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('creates a manufacturer from the model form and selects it', async () => {
    const user = userEvent.setup();
    renderApp(<ModelsScreen />);
    await user.click(await screen.findByRole('button', { name: 'New model' }));
    const form = await screen.findByRole('dialog', { name: 'New model' });
    await user.type(within(form).getByRole('textbox', { name: /^Model name/ }), 'Pixel 9');
    await user.click(within(form).getByRole('button', { name: 'New manufacturer' }));

    const small = await screen.findByRole('dialog', { name: 'New manufacturer' });
    await expectNoA11yViolations(small);
    await user.type(within(small).getByLabelText(/^Name/), 'Google');
    await user.click(within(small).getByRole('button', { name: 'Create manufacturer' }));
    expect(await screen.findByText('Manufacturer "Google" added.')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New manufacturer' })).not.toBeInTheDocument(),
    );
    const manufacturer = within(form).getByRole('combobox', { name: /^Manufacturer/ });
    expect(manufacturer).toHaveTextContent('Google');
    await waitFor(() => expect(manufacturer).toHaveFocus());
    // the model form is still open: nothing was saved yet
    expect(screen.getByRole('dialog', { name: 'New model' })).toBeVisible();
    const [google] = (await manufacturersApi.list({ q: 'Google' })).data;
    expect(google).toBeDefined();
    expect((await modelsApi.list({ q: 'Pixel 9' })).data).toHaveLength(0);
  });

  it('shows the uniqueness error for a manufacturer that already exists', async () => {
    const user = userEvent.setup();
    renderApp(<ModelsScreen />);
    await user.click(await screen.findByRole('button', { name: 'Edit Latitude 5440' }));
    const form = await screen.findByRole('dialog', { name: 'Edit model' });
    await user.click(within(form).getByRole('button', { name: 'New manufacturer' }));
    const small = await screen.findByRole('dialog', { name: 'New manufacturer' });
    await user.type(within(small).getByLabelText(/^Name/), 'Lenovo');
    await user.click(within(small).getByRole('button', { name: 'Create manufacturer' }));
    const name = within(small).getByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'));
    expect(small).toHaveTextContent(/already/i);
    // cancelled, the model keeps its manufacturer
    await user.click(within(small).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New manufacturer' })).not.toBeInTheDocument(),
    );
    expect(within(form).getByRole('combobox', { name: /^Manufacturer/ })).toHaveTextContent('Dell');
  });
});
