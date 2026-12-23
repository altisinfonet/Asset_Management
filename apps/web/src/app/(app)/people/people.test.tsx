import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assetsApi, peopleApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { PeopleScreen } from './people-screen';
import { PersonView } from './view/person-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('PeopleScreen', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('lists active people with and without a login, 34 in all, and has no axe violations', async () => {
    const { container } = renderApp(<PeopleScreen />);
    expect(await screen.findByTestId('people-range')).toHaveTextContent('Showing 1-34 of 34');
    expect(screen.getByRole('row', { name: /Alice Owner/ })).toHaveTextContent('Can sign in');
    expect(screen.getByRole('row', { name: /Jamie Okafor/ })).toHaveTextContent('No login');
    await expectNoA11yViolations(container);
  });

  it('filters by login and by search, with a way out of an empty result', async () => {
    const user = userEvent.setup();
    renderApp(<PeopleScreen />);
    await screen.findByRole('row', { name: /Alice Owner/ });
    await user.click(screen.getByRole('combobox', { name: 'Login' }));
    await user.click(await screen.findByRole('option', { name: 'Can sign in' }));
    await waitFor(() => expect(screen.getByTestId('people-range')).toHaveTextContent('1-4 of 4'));
    await user.click(screen.getByRole('combobox', { name: 'Login' }));
    await user.click(await screen.findByRole('option', { name: 'With or without login' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zzzz');
    expect(await screen.findByRole('heading', { name: 'Nobody matches' })).toBeVisible();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(await screen.findByRole('row', { name: /Alice Owner/ })).toBeVisible();
  });

  it('adds a person and shows the server complaint about a duplicate e-mail on the field', async () => {
    const user = userEvent.setup();
    renderApp(<PeopleScreen />);
    await user.click(await screen.findByRole('button', { name: 'Add person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Dana Reyes');
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'alice@example.org');
    await user.click(within(dialog).getByRole('button', { name: 'Add person' }));
    expect(await within(dialog).findByText('This value is already in use.')).toBeVisible();
    const email = within(dialog).getByRole('textbox', { name: /^Email/ });
    await user.clear(email);
    await user.type(email, 'dana.reyes@school.example');
    await user.click(within(dialog).getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Dana Reyes added.')).toBeVisible();
  });

  it('refuses a phone like "abc" on the field and accepts a real number (AT-022)', async () => {
    const user = userEvent.setup();
    const create = vi.spyOn(peopleApi, 'create');
    renderApp(<PeopleScreen />);
    await user.click(await screen.findByRole('button', { name: 'Add person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Phone Test');
    const phone = within(dialog).getByRole('textbox', { name: /^Phone/ });
    await user.type(phone, 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Add person' }));
    expect(await within(dialog).findByText(/^Enter a phone number/)).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    await user.clear(phone);
    await user.type(phone, '+91 98765 43210');
    await user.click(within(dialog).getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Phone Test added.')).toBeVisible();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ phone: '+91 98765 43210' }));
    create.mockRestore();
  });

  it('shows the department of each person and filters by it with the picker', async () => {
    const user = userEvent.setup();
    renderApp(<PeopleScreen />);
    expect(await screen.findByRole('row', { name: /Alice Owner/ })).toHaveTextContent(
      'Administration',
    );
    await user.click(screen.getByRole('combobox', { name: 'Department' }));
    await user.click(await screen.findByRole('option', { name: /^Library/ }));
    await waitFor(() =>
      expect(screen.queryByRole('row', { name: /Alice Owner/ })).not.toBeInTheDocument(),
    );
    for (const row of screen.getAllByRole('row').slice(1)) expect(row).toHaveTextContent('Library');
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(await screen.findByRole('row', { name: /Alice Owner/ })).toBeVisible();
  });

  it('opens filtered by the department of the link (?department=)', async () => {
    window.history.pushState({}, '', '/people/?department=0190a6b2-0014-7000-8000-000000000001');
    renderApp(<PeopleScreen />);
    expect(await screen.findByRole('row', { name: /Sam Lee/ })).toHaveTextContent('IT');
    expect(screen.queryByRole('row', { name: /Alice Owner/ })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Department' })).toHaveValue('IT'),
    );
  });

  it('the add dialog chooses the department from the list, and sends its id (never free text)', async () => {
    const user = userEvent.setup();
    renderApp(<PeopleScreen />);
    await user.click(await screen.findByRole('button', { name: 'Add person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Dept Dana');
    const picker = within(dialog).getByRole('combobox', { name: 'Department (optional)' });
    await user.click(picker);
    await user.type(picker, 'sci');
    await user.click(await screen.findByRole('option', { name: /^Science/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Dept Dana added.')).toBeVisible();
    const created = (await (await fetch('/v1/people?q=Dept%20Dana')).json()) as {
      data: Array<{ department: string; department_id: string }>;
    };
    expect(created.data[0]).toMatchObject({
      department: 'Science',
      department_id: '0190a6b2-0014-7000-8000-000000000002',
    });
  });

  it('opens a person with Enter on the row', async () => {
    const user = userEvent.setup();
    renderApp(<PeopleScreen />);
    const row = await screen.findByRole('row', { name: /Alice Owner/ });
    row.focus();
    await user.keyboard('{Enter}');
    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/people\/view\?id=/));
  });

  it('a read-only role sees the list but no add button', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<PeopleScreen />);
    await screen.findByRole('row', { name: /Alice Owner/ });
    expect(screen.queryByRole('button', { name: 'Add person' })).not.toBeInTheDocument();
  });
});

describe('PersonView', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  async function holder() {
    const asset = (await assetsApi.list({ assigned: true, sort: ['asset_tag'], limit: 1 }))
      .data[0]!;
    return { asset, personId: asset.current_assignment!.target_id };
  }

  it('shows the details, what the person holds and a history of past custody', async () => {
    const { asset, personId } = await holder();
    window.history.pushState({}, '', `/people/view/?id=${personId}&tab=assets`);
    const { container } = renderApp(<PersonView />, { workflows: true });
    expect(await screen.findByTestId('person-name')).toBeVisible();
    const row = await screen.findByRole('row', { name: new RegExp(asset.asset_tag) });
    expect(within(row).getByRole('link', { name: asset.asset_tag })).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it('the History tab lists every custody period of the person', async () => {
    const { personId } = await holder();
    window.history.pushState({}, '', `/people/view/?id=${personId}&tab=history`);
    renderApp(<PersonView />, { workflows: true });
    const history = await screen.findByRole('list', { name: 'History' });
    expect(within(history).getAllByRole('listitem').length).toBeGreaterThan(0);
    // the server timeline of the person (GET /v1/people/{id}/history): events with the asset tag
    expect(history).toHaveTextContent(/Checked out/);
  });

  it('checks an asset in from the person page and the row disappears', async () => {
    const { asset, personId } = await holder();
    window.history.pushState({}, '', `/people/view/?id=${personId}&tab=assets`);
    const user = userEvent.setup();
    renderApp(<PersonView />, { workflows: true });
    await user.click(await screen.findByRole('button', { name: `Check in ${asset.asset_tag}` }));
    const dialog = await screen.findByRole('dialog', { name: `Check in ${asset.asset_tag}` });
    await user.click(within(dialog).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText(`${asset.asset_tag} checked in.`)).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('row', { name: new RegExp(asset.asset_tag) }),
      ).not.toBeInTheDocument(),
    );
  });

  it('archiving a person who holds assets is refused, then deactivating anyway needs a reason', async () => {
    const { personId } = await holder();
    window.history.pushState({}, '', `/people/view/?id=${personId}`);
    const user = userEvent.setup();
    renderApp(<PersonView />, { workflows: true });
    // 2026-12-23 layout: Archive is in the More menu
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: /^Archive / });
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(await within(dialog).findByText(/still holds assets/)).toBeVisible();
    // the reason is required (the API refuses `force` without one)
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate anyway' }));
    expect(await within(dialog).findByText('This field is required.')).toBeVisible();
    await user.type(within(dialog).getByRole('textbox', { name: /^Reason/ }), 'Left the school');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate anyway' }));
    expect(await screen.findByText(/deactivated\./)).toBeVisible();
  });

  it('0.8.5 (F-8): an Administrator erases a person without a login after confirming; not one with a login', async () => {
    const people = (await peopleApi.list({ limit: 200 })).data;
    const noLogin = people.find((p) => !p.user_id && p.email)!;
    const withLogin = people.find((p) => p.user_id)!;
    const user = userEvent.setup();
    window.history.pushState({}, '', `/people/view/?id=${withLogin.id}`);
    const { unmount } = renderApp(<PersonView />, { workflows: true });
    await screen.findByTestId('person-name');
    // Archive is the only extra action, so it is a plain button and there is no More menu to hide Erase
    expect(screen.getByRole('button', { name: 'Archive' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Erase' })).not.toBeInTheDocument();
    unmount();

    window.history.pushState({}, '', `/people/view/?id=${noLogin.id}`);
    const { container } = renderApp(<PersonView />, { workflows: true });
    await user.click(await screen.findByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu');
    // both destructive, Erase last
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Archive', 'Erase']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Erase' }));
    const dialog = await screen.findByRole('dialog', { name: `Erase ${noLogin.display_name}?` });
    expect(within(dialog).getByTestId('person-erase-details')).toHaveTextContent(/Erased person/);
    await expectNoA11yViolations(container);
    const submit = within(dialog).getByRole('button', { name: 'Erase person' });
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /erased for good/ }));
    await user.click(submit);
    expect(await screen.findByText(`${noLogin.display_name} is being erased`)).toBeVisible();
    expect((await peopleApi.get(noLogin.id)).value).toMatchObject({
      display_name: 'Erased person',
      email: null,
    });
  });

  it('a Manager does not see Erase', async () => {
    seedSession(MOCK_ACCOUNTS.manager);
    const noLogin = (await peopleApi.list({ limit: 200 })).data.find((p) => !p.user_id)!;
    window.history.pushState({}, '', `/people/view/?id=${noLogin.id}`);
    renderApp(<PersonView />, { workflows: true });
    await screen.findByTestId('person-name');
    expect(screen.queryByRole('button', { name: 'Erase' })).not.toBeInTheDocument();
    // no More menu that could hold it either: Archive, the only other action, is a plain button
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
  });

  it('shows the not-found screen for an unknown person', async () => {
    window.history.pushState({}, '', '/people/view/?id=0190a6b2-0011-7000-8000-000000009999');
    renderApp(<PersonView />, { workflows: true });
    expect(await screen.findByTestId('person-not-found')).toBeVisible();
  });
});
