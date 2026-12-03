import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { loadState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { OperatorLoginScreen } from './operator-login-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function renderLogin() {
  return renderApp(
    <OperatorSessionProvider>
      <OperatorLoginScreen />
    </OperatorSessionProvider>,
  );
}

async function fill({
  email = MOCK_OPERATOR.email as string,
  password = MOCK_OPERATOR.password as string,
  code = MOCK_OPERATOR.code as string,
}: { email?: string; password?: string; code?: string } = {}) {
  const user = userEvent.setup();
  if (email) await user.type(screen.getByLabelText(/^Email/), email);
  if (password) await user.type(screen.getByLabelText(/^Password/), password);
  if (code) await user.type(screen.getByLabelText(/^Authenticator code/), code);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

describe('OperatorLoginScreen', () => {
  beforeEach(() => {
    resetRouter();
    setOperatorCsrfToken(undefined);
  });

  it('has labelled fields, a numeric one-time-code field and no axe violations', async () => {
    const { container } = renderLogin();
    expect(screen.getByRole('heading', { level: 1, name: 'Operator console' })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveFocus());
    const code = screen.getByLabelText(/^Authenticator code/);
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('autocomplete', 'current-password');
    await expectNoA11yViolations(container);
  });

  it('requires the authenticator code before calling the API', async () => {
    const calls = vi.fn();
    server.use(
      http.post('/v1/operator/auth/login', () => {
        calls();
        return HttpResponse.json({});
      }),
    );
    renderLogin();
    await fill({ code: '' });
    expect(
      await screen.findByText('Enter the 6-digit code from your authenticator app.'),
    ).toBeVisible();
    expect(screen.getByLabelText(/^Authenticator code/)).toHaveFocus();
    expect(calls).not.toHaveBeenCalled();
  });

  it('keeps only the digits of a pasted code', async () => {
    renderLogin();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(/^Authenticator code/));
    await user.paste('123 456');
    expect(screen.getByLabelText(/^Authenticator code/)).toHaveValue('123456');
  });

  it('answers a wrong password and a wrong code with the same message', async () => {
    const first = renderLogin();
    await fill({ password: 'wrong password' });
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toBe('Email, password or authenticator code is incorrect.');
    first.unmount();

    renderLogin();
    await fill({ code: '000000' });
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('says how long to wait when throttled', async () => {
    renderLogin();
    await fill({ email: MOCK_OPERATOR.lockedEmail });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many sign-in attempts. Try again in 2 minutes.',
    );
  });

  it('says when the console is not enabled on the server', async () => {
    server.use(
      http.get('/v1/operator/auth/me', () =>
        HttpResponse.json(
          { code: 'not-found', status: 404, title: 'Not found' },
          { status: 404, headers: { 'content-type': 'application/problem+json' } },
        ),
      ),
    );
    renderLogin();
    expect(
      await screen.findByText('The operator console is not enabled on this server.'),
    ).toBeVisible();
  });

  it('signs in and opens the console without touching the tenant session', async () => {
    renderLogin();
    await fill();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/operator'));
    expect(loadState().session).toBeUndefined();
  });
});
