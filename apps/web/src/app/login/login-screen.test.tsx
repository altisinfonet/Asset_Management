import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOCK_ACCOUNTS,
  MOCK_PASSWORD,
  MOCK_PENDING_SIGNUP,
  MOCK_RECOVERY_CODES,
  MOCK_TOTP_CODE,
} from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { findUser, loadState, updateState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { LoginScreen } from './login-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

async function fillCredentials(email: string, password = MOCK_PASSWORD) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/^Email/), email);
  await user.type(screen.getByLabelText(/^Password/), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('LoginScreen', () => {
  beforeEach(() => resetRouter());

  it('has labelled fields, a forgot-password link and no axe violations', async () => {
    const { container } = renderApp(<LoginScreen />);
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveFocus());
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    await expectNoA11yViolations(container);
  });

  it('validates before calling the API and moves focus to the first invalid field', async () => {
    const calls = vi.fn();
    server.use(
      http.post('/v1/auth/login', () => {
        calls();
        return HttpResponse.json({});
      }),
    );
    renderApp(<LoginScreen />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email address.')).toBeVisible();
    expect(screen.getByText('Enter your password.')).toBeVisible();
    expect(screen.getByLabelText(/^Email/)).toHaveFocus();
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute('aria-invalid', 'true');

    await user.type(screen.getByLabelText(/^Email/), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeVisible();
    expect(calls).not.toHaveBeenCalled();
  });

  it('answers wrong credentials with one announced message that does not name the cause', async () => {
    const unknown = renderApp(<LoginScreen />);
    await fillCredentials('ghost@example.org', 'wrong password');
    const unknownText = (await screen.findByRole('alert')).textContent;
    expect(unknownText).toBe('Email or password is incorrect.');
    expect(router.replace).not.toHaveBeenCalled();
    unknown.unmount();

    // known account, wrong password: the very same text
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner, 'wrong password');
    expect((await screen.findByRole('alert')).textContent).toBe(unknownText);
  });

  it('says how long to wait when throttled', async () => {
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.locked);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many sign-in attempts. Try again in 2 minutes.',
    );
  });

  it('signs in and goes to the dashboard, or to a safe ?next= target', async () => {
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('honours ?next= for same-origin paths and ignores external ones', async () => {
    window.history.pushState({}, '', '/login/?next=%2Fassets%2F');
    const first = renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/assets/'));
    first.unmount();

    router.replace.mockReset();
    window.history.pushState({}, '', '/login/?next=https%3A%2F%2Fevil.example');
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('explains why you are here when the session ended or you signed out', async () => {
    window.history.pushState({}, '', '/login/?reason=expired');
    const { unmount } = renderApp(<LoginScreen />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your session ended. Sign in again to continue.',
    );
    unmount();
    window.history.pushState({}, '', '/login/?reason=signed_out');
    renderApp(<LoginScreen />);
    expect(screen.getByRole('status')).toHaveTextContent('You have been signed out.');
  });

  it('MFA: asks for the code, rejects a wrong one, accepts the right one', async () => {
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Two-step verification' });
    expect(heading).toBeVisible();
    const code = screen.getByLabelText(/^Authentication code/);
    await waitFor(() => expect(code).toHaveFocus());
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');

    expect(code).toHaveAttribute('maxlength', '6');
    // the account that is signing in is shown, with a way back for someone else
    expect(screen.getByTestId('mfa-account')).toHaveTextContent(MOCK_ACCOUNTS.mfaOwner);
    expect(screen.getByRole('button', { name: 'Not you?' })).toBeVisible();

    // six digits are sent on their own, without pressing Verify
    const user = userEvent.setup();
    await user.type(code, '000000');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct');
    expect(router.replace).not.toHaveBeenCalled();
    // Verify still sends the code again on request
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct');

    await user.clear(code);
    await user.type(code, `${MOCK_TOTP_CODE.slice(0, 3)} ${MOCK_TOTP_CODE.slice(3)}`); // typed with a space
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('MFA: a complete code is sent once, and a pasted "123 456" or "123-456" is cleaned', async () => {
    let requests = 0;
    server.use(
      http.post('/v1/auth/mfa/verify', () => {
        requests += 1;
        return HttpResponse.json(
          { code: 'mfa-invalid-code', title: 'wrong code', status: 401 },
          { status: 401, headers: { 'content-type': 'application/problem+json' } },
        );
      }),
    );
    renderApp(<LoginScreen />);
    const user = await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    const code = await screen.findByLabelText(/^Authentication code/);
    await waitFor(() => expect(code).toHaveFocus());

    await user.paste('123 456');
    expect(code).toHaveValue('123456');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct');
    expect(requests).toBe(1);

    // Enter on the same complete code sends it once more, on request
    await user.keyboard('{Enter}');
    await waitFor(() => expect(requests).toBe(2));

    // fewer than six digits are never sent on their own
    await user.clear(code);
    await user.paste('654-32');
    expect(code).toHaveValue('65432');
    expect(requests).toBe(2);
    await user.type(code, '1');
    await waitFor(() => expect(requests).toBe(3));
  });

  it('MFA: "Not you?" goes back to the email field', async () => {
    renderApp(<LoginScreen />);
    const user = await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    await user.click(await screen.findByRole('button', { name: 'Not you?' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveFocus());
    expect(screen.getByLabelText(/^Password/)).toHaveValue('');
  });

  it('MFA: a recovery code works once', async () => {
    renderApp(<LoginScreen />);
    const user = await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    await user.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    const field = screen.getByLabelText(/^Recovery code/);
    await waitFor(() => expect(field).toHaveFocus());
    await user.type(field, MOCK_RECOVERY_CODES[1]!);
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('MFA: an expired challenge sends the user back to the password step with a notice', async () => {
    server.use(
      http.post('/v1/auth/mfa/verify', () =>
        HttpResponse.json(
          { code: 'mfa-challenge-expired', title: 'expired', status: 401 },
          { status: 401, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    renderApp(<LoginScreen />);
    const user = await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    await user.type(await screen.findByLabelText(/^Authentication code/), MOCK_TOTP_CODE);
    expect(
      await screen.findByText('Your sign-in timed out. Enter your password again.'),
    ).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(screen.getByLabelText(/^Password/)).toHaveValue('');
  });

  it('asks which organisation when the email belongs to several', async () => {
    renderApp(<LoginScreen />);
    const user = await fillCredentials(MOCK_ACCOUNTS.multiTenant);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Choose your organisation' }),
    ).toBeVisible();
    expect(screen.getByRole('radio', { name: 'Acme Schools' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Globex Clinics' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('goes to MFA enrolment when the organisation requires it and the user has none', async () => {
    window.history.pushState({}, '', '/login/?next=%2Fassets%2F');
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.mfaRequired);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/mfa/enroll?next=%2Fassets%2F'),
    );
  });

  it('a suspended organisation: the right password is refused with the API words, no request id (B.60)', async () => {
    updateState((state) => {
      state.suspended = true;
    });
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('This workspace is not active. Contact your administrator.');
    expect(router.replace).not.toHaveBeenCalled();
    // a wrong password still says only that
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Email or password is incorrect.'),
    );
  });

  it('a suspended organisation: the same words after choosing the organisation and after the two-step code', async () => {
    const tenant = renderApp(<LoginScreen />);
    let user = await fillCredentials(MOCK_ACCOUNTS.multiTenant);
    await screen.findByRole('heading', { level: 1, name: 'Choose your organisation' });
    updateState((state) => {
      state.suspended = true;
    });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This workspace is not active. Contact your administrator.',
    );
    tenant.unmount();

    // suspended between the password and the code: the session is refused when it is loaded
    updateState((state) => {
      state.suspended = false;
    });
    renderApp(<LoginScreen />);
    user = await fillCredentials(MOCK_ACCOUNTS.mfaOwner);
    const code = await screen.findByLabelText(/^Authentication code/);
    updateState((state) => {
      state.suspended = true;
    });
    await user.type(code, MOCK_TOTP_CODE);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This workspace is not active. Contact your administrator.',
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('reports a network failure without leaving the form', async () => {
    server.use(http.post('/v1/auth/login', () => HttpResponse.error()));
    renderApp(<LoginScreen />);
    await fillCredentials(MOCK_ACCOUNTS.owner);
    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  describe('a sign-up not finished yet (ED-78, 2026-12-09)', () => {
    beforeEach(() => window.localStorage.clear());

    it('email not confirmed: "Confirm your email" with Send again and Use a different email', async () => {
      const { container } = renderApp(<LoginScreen />);
      const user = await fillCredentials(
        MOCK_PENDING_SIGNUP.unconfirmed,
        MOCK_PENDING_SIGNUP.password,
      );
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Confirm your email' }),
      ).toHaveFocus();
      expect(screen.getByText(/Open the link we sent to unconfirmed@example\.org/)).toBeVisible();
      await expectNoA11yViolations(container);
      await user.click(screen.getByRole('button', { name: 'Send again' }));
      expect(
        await screen.findByText('We sent a new link. The earlier link no longer works.'),
      ).toBeVisible();
      expect(router.replace).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Use a different email' }));
      expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
      await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveFocus());
      expect(screen.getByLabelText(/^Password/)).toHaveValue('');
    });

    it('email confirmed: "Create your organisation" in place; creating signs the owner in', async () => {
      const { container } = renderApp(<LoginScreen />);
      const user = await fillCredentials(
        MOCK_PENDING_SIGNUP.confirmed,
        MOCK_PENDING_SIGNUP.password,
      );
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Create your organisation' }),
      ).toBeVisible();
      expect(screen.getByText(/Your email unfinished@example\.org is confirmed/)).toBeVisible();
      expect(screen.getByText(/You can finish it until/)).toBeVisible();
      await expectNoA11yViolations(container);
      await user.type(screen.getByLabelText(/^Organisation name/), 'Pine Ridge Academy');
      await user.click(screen.getByRole('button', { name: 'Create organisation' }));
      await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
      expect(findUser('new.owner@example.org')?.tenantName).toBe('Pine Ridge Academy');
    });

    it('a token that timed out sends the person back to sign in again', async () => {
      server.use(
        http.post('/v1/signup/organisation', () =>
          HttpResponse.json(
            { type: 'about:blank', title: 'Token expired', status: 410, code: 'token-expired' },
            { status: 410, headers: { 'content-type': 'application/problem+json' } },
          ),
        ),
      );
      renderApp(<LoginScreen />);
      const user = await fillCredentials(
        MOCK_PENDING_SIGNUP.confirmed,
        MOCK_PENDING_SIGNUP.password,
      );
      await user.type(await screen.findByLabelText(/^Organisation name/), 'Late School');
      await user.click(screen.getByRole('button', { name: 'Create organisation' }));
      expect(
        await screen.findByText('Signing in to finish your sign-up timed out. Sign in again.'),
      ).toBeVisible();
      expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    });

    it('a wrong password of a sign-up is the same "incorrect" message', async () => {
      renderApp(<LoginScreen />);
      await fillCredentials(MOCK_PENDING_SIGNUP.confirmed, 'wrong password');
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Email or password is incorrect.',
      );
    });
  });
});
