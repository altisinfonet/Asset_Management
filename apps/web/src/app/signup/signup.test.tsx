import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateOrganisationDialog } from '@/components/app-shell/create-organisation-dialog';
import { AppShell } from '@/components/app-shell/app-shell';
import {
  MOCK_ACCOUNTS,
  MOCK_BREACHED_PASSWORD,
  MOCK_SIGNUP_LINK_PASSWORD,
  MOCK_SIGNUP_TOKENS,
  MOCK_SIGNUP_TOO_MANY,
} from '@/mocks/fixtures';
import { findUser, loadState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { LoginScreen } from '../login/login-screen';
import { SignupScreen } from './signup-screen';
import { VerifyScreen } from './verify/verify-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const PASSWORD = 'a long enough passphrase';

async function fill(email = 'ana.silva@example.org', password = PASSWORD) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(/^Your name/), 'Ana Silva');
  await user.type(screen.getByLabelText(/^Work email/), email);
  await user.type(screen.getByLabelText(/^Password/), password);
  await user.click(screen.getByRole('checkbox', { name: /^I agree to the Terms of Service/ }));
  await user.click(screen.getByRole('button', { name: 'Sign up' }));
}

describe('SignupScreen (ED-78, two steps)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('asks only for the person; accessible, a hidden honeypot, then "Check your email" with Send again', async () => {
    const { container } = renderApp(<SignupScreen />);
    await screen.findByLabelText(/^Your name/);
    expect(screen.queryByLabelText(/^Organisation name/)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    const honeypot = container.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot.closest('[aria-hidden]')).not.toBeNull();
    await fill();
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
    expect(screen.getByText(/We sent a link to ana\.silva@example\.org/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(await screen.findByText('We sent the link again.')).toBeVisible();
  });

  it('0.8.5 (F-6): the Terms of Service and the Privacy policy must be accepted; both link to the website', async () => {
    const user = userEvent.setup();
    renderApp(<SignupScreen />);
    await user.type(await screen.findByLabelText(/^Your name/), 'Ana Silva');
    await user.type(screen.getByLabelText(/^Work email/), 'ana.silva@example.org');
    await user.type(screen.getByLabelText(/^Password/), PASSWORD);
    const box = screen.getByRole('checkbox', { name: /^I agree to the Terms of Service/ });
    expect(box).not.toBeChecked();
    expect(screen.getByRole('link', { name: /^Terms of Service/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/terms\/$/),
    );
    expect(screen.getByRole('link', { name: /^Privacy policy/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/privacy\/$/),
    );
    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(
      await screen.findByText('Agree to the Terms of Service and the Privacy policy to sign up.'),
    ).toBeVisible();
    expect(box).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Check your email' })).not.toBeInTheDocument();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
  });

  it('checks the fields first, and shows the server password error at the field', async () => {
    renderApp(<SignupScreen />);
    await screen.findByLabelText(/^Your name/);
    await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(await screen.findByText('Enter your name.')).toBeVisible();
    expect(screen.getByLabelText(/^Your name/)).toHaveFocus();
    await fill('ana.silva@example.org', MOCK_BREACHED_PASSWORD);
    expect(await screen.findByText(/appeared in a data breach/)).toBeVisible();
  });

  it('too many sign-ups say so; a closed sign-up says to ask us', async () => {
    const { unmount } = renderApp(<SignupScreen />);
    await fill(MOCK_SIGNUP_TOO_MANY);
    expect(await screen.findByText(/Too many sign-ups from here today/)).toBeVisible();
    unmount();
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupClosed: true }));
    renderApp(<SignupScreen />);
    expect(
      await screen.findByText('Sign-up is closed. Ask us to create your organisation.'),
    ).toBeVisible();
  });

  it('the sign-in page says "Don\'t have an account? Sign up" only while sign-up is open', async () => {
    const { unmount } = renderApp(<LoginScreen />);
    expect(await screen.findByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/signup');
    expect(screen.getByText("Don't have an account?")).toBeVisible();
    // 0.8.5 (F-6): the Terms of Service and the Privacy policy below the card
    expect(
      within(screen.getByTestId('legal-links')).getByRole('link', { name: /^Privacy policy/ }),
    ).toHaveAttribute('target', '_blank');
    // 2026-12-09: an unfinished sign-up simply signs in; no separate link
    expect(
      screen.queryByRole('link', { name: 'Finish creating your organisation' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create an organisation' })).not.toBeInTheDocument();
    unmount();
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupClosed: true }));
    renderApp(<LoginScreen />);
    await screen.findByRole('button', { name: 'Sign in' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: 'Sign up' })).not.toBeInTheDocument();
  });
});

describe('VerifyScreen: Create your organisation (ED-78, 2026-12-09)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('a valid link confirms the email and asks for the organisation; creating signs its owner in', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.valid}`);
    const { container } = renderApp(<VerifyScreen />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    expect(screen.getByText(/Your email ana\.silva@example\.org is confirmed/)).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    expect(await screen.findByText('Enter the name of your organisation.')).toBeVisible();
    await userEvent.type(screen.getByLabelText(/^Organisation name/), 'Pine Ridge Academy');
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(findUser('new.owner@example.org')?.tenantName).toBe('Pine Ridge Academy');
  });

  it('0.8.7 (AUDIT B.131, F-6): a sign-up without an acceptance of the Terms in force asks for the box before creating', async () => {
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupTermsRequired: true }));
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.valid}`);
    const user = userEvent.setup();
    const { container } = renderApp(<VerifyScreen />);
    const box = await screen.findByRole('checkbox', { name: /^I agree to the Terms of Service/ });
    expect(box).not.toBeChecked();
    expect(
      screen.getByText(
        'Before you create your organisation or join one, agree to our current Terms of Service and Privacy policy.',
      ),
    ).toBeVisible();
    await expectNoA11yViolations(container);
    await user.type(screen.getByLabelText(/^Organisation name/), 'Pine Ridge Academy');
    await user.click(screen.getByRole('button', { name: 'Create organisation' }));
    const required =
      'Agree to the Terms of Service and the Privacy policy to create or join an organisation.';
    expect(await screen.findByText(required)).toBeVisible();
    expect(box).toHaveFocus();
    expect(loadState().session).toBeFalsy();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(findUser('new.owner@example.org')?.tenantName).toBe('Pine Ridge Academy');
  });

  it('asks for the password chosen at sign-up before the step; a wrong one says so (2026-12-09)', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.password}`);
    const { container } = renderApp(<VerifyScreen />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Enter your password' }),
    ).toHaveFocus();
    expect(screen.getByText(/Your email ana\.silva@example\.org is confirmed/)).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.type(screen.getByLabelText(/^Password/), 'not the right one at all');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('That is not the password you chose. Try again, or set a new one.'),
    ).toBeVisible();
    await userEvent.clear(screen.getByLabelText(/^Password/));
    await userEvent.type(screen.getByLabelText(/^Password/), MOCK_SIGNUP_LINK_PASSWORD);
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
  });

  it('Forgot the password you chose? Set a new one, then the step', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.password}`);
    const { container } = renderApp(<VerifyScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Forgot the password you chose? Set a new one' }),
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Set a new password' }),
    ).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.type(screen.getByLabelText(/^New password/), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText('Use at least 12 characters.')).toBeVisible();
    await userEvent.clear(screen.getByLabelText(/^New password/));
    await userEvent.type(screen.getByLabelText(/^New password/), 'A brand new long passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    await userEvent.type(screen.getByLabelText(/^Organisation name/), 'Owner School');
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
  });

  it('an invited person sees the invitation first and joins it', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.invited}`);
    const { container } = renderApp(<VerifyScreen />);
    expect(await screen.findByRole('heading', { name: 'You have been invited' })).toBeVisible();
    expect(screen.getByText('Oak Valley School')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Or create your own organisation' })).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Join Oak Valley School' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
    expect(findUser('new.owner@example.org')?.tenantName).toBe('Oak Valley School');
  });

  it('an expired link and an unknown one say so, with Sign up again', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.expired}`);
    const { unmount } = renderApp(<VerifyScreen />);
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeVisible();
    unmount();
    window.history.pushState({}, '', '/signup/verify/?token=nope');
    renderApp(<VerifyScreen />);
    expect(await screen.findByRole('heading', { name: 'This link is not valid' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign up again' })).toHaveAttribute('href', '/signup');
  });

  it('a second Free organisation: a paid plan, no request for approval', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.second}`);
    const { container } = renderApp(<VerifyScreen />);
    await userEvent.type(await screen.findByLabelText(/^Organisation name/), 'Hillside Primary');
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    expect(
      await screen.findByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    expect(
      screen.getByText(/To create Hillside Primary, choose a paid plan for it\./),
    ).toBeVisible();
    expect(
      screen.getByText('Joining organisations that invited you is never limited.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /approval/i })).toBeNull();
    // (the UPI AutoPay choice of 0.7.1 says renewals are approved in the UPI app: not an approval of the organisation)
    expect(
      screen.queryByText(/approve/i, {
        ignore: 'script, style, [data-testid="payment-method-choice"] *',
      }),
    ).toBeNull();
    expect(
      screen.getByText(
        'Choosing a plan opens the payment page. The organisation is created once the payment goes through.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create on Starter' })).toBeVisible();
    await expectNoA11yViolations(container);
    // Change the name goes back to the form
    await userEvent.click(screen.getByRole('button', { name: 'Change the name' }));
    expect(await screen.findByLabelText(/^Organisation name/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    expect(
      await screen.findByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    // a paid plan instead: the placeholder checkout creates it and signs in
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
  });
});

describe('Create an organisation in the user menu (ED-78, 2026-12-09)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('is in the user menu while sign-up is open, and not when it is closed', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const { unmount } = renderApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    const menu = await screen.findByRole('menu');
    await userEvent.click(
      await within(menu).findByRole('menuitem', { name: 'Create an organisation' }),
    );
    expect(await screen.findByRole('dialog', { name: 'Create an organisation' })).toBeVisible();
    unmount();
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupClosed: true }));
    renderApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    const closedMenu = await screen.findByRole('menu');
    await new Promise((r) => setTimeout(r, 50));
    expect(
      within(closedMenu).queryByRole('menuitem', { name: 'Create an organisation' }),
    ).toBeNull();
  });

  it('shows the invitations, creates one Free organisation and switches to it; a second is refused', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const reload = vi.fn();
    const { unmount } = renderApp(
      <CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
    expect(await within(dialog).findByText('Oak Valley School')).toBeVisible();
    await expectNoA11yViolations(dialog);
    await userEvent.type(within(dialog).getByLabelText(/^Organisation name/), 'Second Site');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(within(dialog).getByText('Switching to Second Site...')).toBeVisible();
    expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Second Site');
    unmount();

    renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
    const again = await screen.findByRole('dialog', { name: 'Create an organisation' });
    await userEvent.type(await within(again).findByLabelText(/^Organisation name/), 'Third Site');
    await userEvent.click(within(again).getByRole('button', { name: 'Create organisation' }));
    expect(
      await within(again).findByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    expect(within(again).queryByRole('button', { name: /approval/i })).toBeNull();
    expect(within(again).getByRole('button', { name: 'Create on Starter' })).toBeVisible();
    expect(within(again).getByRole('button', { name: 'Create on Pro' })).toBeVisible();
    await userEvent.click(within(again).getByRole('button', { name: 'Change the name' }));
    expect(await within(again).findByLabelText(/^Organisation name/)).toBeVisible();
  });

  it('joins an invitation and switches there', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const reload = vi.fn();
    renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
    const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Join Oak Valley School' }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Oak Valley School');
  });

  describe('0.8.6 (AUDIT B.129, F-6): the Terms box only when the person must agree again', () => {
    const TERMS_BOX = { name: /^I agree to the Terms of Service/ };
    const REQUIRED =
      'Agree to the Terms of Service and the Privacy policy to create or join an organisation.';
    const mockPlan = (state: Record<string, unknown>) =>
      window.localStorage.setItem('at-mock-plan', JSON.stringify(state));

    it('an acceptance carried over: no box', async () => {
      seedSession(MOCK_ACCOUNTS.owner);
      renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={vi.fn()} />);
      const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
      await within(dialog).findByLabelText(/^Organisation name/);
      expect(within(dialog).queryByRole('checkbox', TERMS_BOX)).toBeNull();
    });

    it('creating: the box is required, then the organisation is created', async () => {
      mockPlan({ termsRequired: true });
      seedSession(MOCK_ACCOUNTS.owner);
      const reload = vi.fn();
      const user = userEvent.setup();
      renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
      const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
      const box = await within(dialog).findByRole('checkbox', TERMS_BOX);
      expect(box).not.toBeChecked();
      expect(
        within(dialog).getByText(/agree to our current Terms of Service and Privacy policy/),
      ).toBeVisible();
      await expectNoA11yViolations(dialog);
      await user.type(within(dialog).getByLabelText(/^Organisation name/), 'Second Site');
      await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
      expect(await within(dialog).findByText(REQUIRED)).toBeVisible();
      expect(box).toHaveFocus();
      expect(reload).not.toHaveBeenCalled();
      await user.click(box);
      expect(within(dialog).queryByText(REQUIRED)).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Second Site');
    });

    it('joining: the box is required, then the invitation is joined', async () => {
      mockPlan({ termsRequired: true });
      seedSession(MOCK_ACCOUNTS.owner);
      const reload = vi.fn();
      const user = userEvent.setup();
      renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
      const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
      const join = await within(dialog).findByRole('button', { name: 'Join Oak Valley School' });
      await user.click(join);
      expect(await within(dialog).findByText(REQUIRED)).toBeVisible();
      expect(reload).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('checkbox', TERMS_BOX));
      await user.click(join);
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Oak Valley School');
    });

    it('a 422 at /accept_terms (the Terms changed meanwhile) shows the box; a paid plan asks for it too', async () => {
      mockPlan({ inAppFreeUsed: true });
      seedSession(MOCK_ACCOUNTS.owner);
      const reload = vi.fn();
      const user = userEvent.setup();
      renderApp(<CreateOrganisationDialog open onOpenChange={() => undefined} reload={reload} />);
      const dialog = await screen.findByRole('dialog', { name: 'Create an organisation' });
      await user.type(await within(dialog).findByLabelText(/^Organisation name/), 'Paid Site');
      expect(within(dialog).queryByRole('checkbox', TERMS_BOX)).toBeNull();
      // the Terms change after the step was loaded
      mockPlan({ inAppFreeUsed: true, termsRequired: true });
      await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
      expect(await within(dialog).findByText(REQUIRED)).toBeVisible();
      const box = within(dialog).getByRole('checkbox', TERMS_BOX);
      await user.click(box);
      await user.click(within(dialog).getByRole('button', { name: 'Create organisation' }));
      // the second Free organisation: a paid plan, the box still there and ticked
      expect(
        await within(dialog).findByRole('heading', {
          name: 'You already have a Free organisation',
        }),
      ).toBeVisible();
      const paidBox = within(dialog).getByRole('checkbox', TERMS_BOX);
      expect(paidBox).toBeChecked();
      await user.click(paidBox);
      await user.click(within(dialog).getByRole('button', { name: 'Create on Starter' }));
      expect(await within(dialog).findByText(REQUIRED)).toBeVisible();
      expect(reload).not.toHaveBeenCalled();
      await user.click(paidBox);
      await user.click(within(dialog).getByRole('button', { name: 'Create on Starter' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(findUser(MOCK_ACCOUNTS.owner)?.tenantName).toBe('Paid Site');
    });
  });
});
