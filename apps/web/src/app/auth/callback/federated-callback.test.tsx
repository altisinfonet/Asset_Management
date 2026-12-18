import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberFlow } from '@/lib/auth/federated';
import { MOCK_FEDERATED } from '@/mocks/federated-handlers';
import { MOCK_ACCOUNTS, MOCK_TOTP_CODE } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { loadState, updateState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { FederatedCallback, resetFederatedCallback } from './federated-callback';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const problem = (status: number, code: string) =>
  HttpResponse.json(
    { type: 'about:blank', title: code, status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

function arrive(provider: 'google' | 'microsoft', query: string) {
  window.history.pushState({}, '', `/auth/callback/${provider}/?${query}`);
}

describe('FederatedCallback (ED-98)', () => {
  beforeEach(() => {
    resetRouter();
    resetFederatedCallback();
    window.sessionStorage.clear();
  });

  it('signs in with Google, goes to the page the person came for and clears the code from the address bar', async () => {
    rememberFlow({ provider: 'google', intent: 'sign_in', next: '/assets' });
    arrive('google', 'code=mock-signin-google&state=mock-state-1');
    renderApp(<FederatedCallback provider="google" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/assets'));
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/auth/callback/google/');
    expect(loadState().session?.email).toBe(MOCK_ACCOUNTS.owner);
    // the flow is read once
    expect(window.sessionStorage.length).toBe(0);
  });

  it('never follows a "next" that leaves the app', async () => {
    rememberFlow({ provider: 'google', intent: 'sign_in', next: '//evil.example/x' });
    arrive('google', 'code=mock-signin-google&state=mock-state-1');
    renderApp(<FederatedCallback provider="google" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('still asks for the second step of an account that has it', async () => {
    updateState((s) => {
      s.mfaEnrolled.push(MOCK_ACCOUNTS.owner);
    });
    arrive('google', 'code=mock-signin-google&state=mock-state-1');
    renderApp(<FederatedCallback provider="google" />);
    expect(await screen.findByText('Your Google account')).toBeVisible();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Authentication code|^Code/), MOCK_TOTP_CODE);
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(loadState().session?.mfaVerified).toBe(true);
  });

  it('a new person from Microsoft fills name, password and the Terms, then creates the organisation', async () => {
    rememberFlow({ provider: 'microsoft', intent: 'sign_up' });
    arrive('microsoft', 'code=mock-signin-microsoft&state=mock-state-2');
    const { container } = renderApp(<FederatedCallback provider="microsoft" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Finish signing up' }),
    ).toBeVisible();
    expect(
      screen.getByText(new RegExp(MOCK_FEDERATED.newPerson.replace(/\./g, '\\.'))),
    ).toBeVisible();
    expect(screen.getByLabelText(/^Your name|^Name/)).toHaveValue(MOCK_FEDERATED.newPersonName);
    await expectNoA11yViolations(container);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Password/), 'a long enough password');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    // the Terms are never ticked for the person
    expect(
      await screen.findByText('Agree to the Terms of Service and the Privacy policy to sign up.'),
    ).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Create your organisation' })).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
  });

  it('says why when no account uses the provider account, with the way back to sign in', async () => {
    server.use(
      http.post('/v1/auth/federated/callback', () => problem(401, 'federated-not-linked')),
    );
    rememberFlow({ provider: 'google', intent: 'sign_in' });
    arrive('google', 'code=x&state=mock-state-3');
    renderApp(<FederatedCallback provider="google" />);
    expect(await screen.findByText(/No account here uses this Google account/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });

  it('an unverified email on the sign-up page points back to the sign-up', async () => {
    server.use(
      http.post('/v1/auth/federated/callback', () => problem(403, 'federated-email-unverified')),
    );
    rememberFlow({ provider: 'microsoft', intent: 'sign_up' });
    arrive('microsoft', 'code=x&state=mock-state-4');
    renderApp(<FederatedCallback provider="microsoft" />);
    expect(await screen.findByText(/Microsoft did not confirm the email address/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to sign up' })).toHaveAttribute(
      'href',
      '/signup',
    );
  });

  it('a cancelled sign-in at the provider calls nothing', async () => {
    const calls = vi.fn();
    server.use(
      http.post('/v1/auth/federated/callback', () => {
        calls();
        return HttpResponse.json({});
      }),
    );
    arrive('google', 'error=access_denied&state=mock-state-5');
    renderApp(<FederatedCallback provider="google" />);
    expect(await screen.findByText('The sign-in with Google was cancelled.')).toBeVisible();
    expect(calls).not.toHaveBeenCalled();
  });

  it('finishes a link started in Account > Security and goes back there', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    rememberFlow({ provider: 'google', intent: 'link' });
    arrive('google', 'code=mock-link-google&state=mock-state-6');
    renderApp(<FederatedCallback provider="google" />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/account/security?linked=google'),
    );
    // the browser was signed in already: the page never sends it to the dashboard instead
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(loadState().federatedLinks?.[MOCK_ACCOUNTS.owner]?.[0]?.provider).toBe('google');
  });
});
