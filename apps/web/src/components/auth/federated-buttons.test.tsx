import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { FederatedButtons } from './federated-buttons';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const goToProvider = vi.fn();
vi.mock('@/lib/auth/federated', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/federated')>()),
  goToProvider: (url: string) => goToProvider(url),
}));

describe('FederatedButtons (ED-98)', () => {
  beforeEach(() => {
    resetRouter();
    goToProvider.mockReset();
    window.sessionStorage.clear();
  });

  it('shows a button per provider the server offers and sends the page to the provider', async () => {
    const { container } = renderApp(<FederatedButtons intent="sign_in" next="/assets" />);
    const google = await screen.findByRole('button', { name: 'Sign in with Google' });
    expect(screen.getByRole('button', { name: 'Sign in with Microsoft' })).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.setup().click(google);
    await waitFor(() => expect(goToProvider).toHaveBeenCalledTimes(1));
    expect(goToProvider.mock.calls[0]![0]).toMatch(/\/auth\/callback\/google\/\?code=/);
    // the flow (not a secret) waits in this tab for the callback page
    expect(JSON.parse(window.sessionStorage.getItem('at.federated-flow')!)).toEqual({
      provider: 'google',
      intent: 'sign_in',
      next: '/assets',
    });
  });

  it('says "Sign up with" on the sign-up page', async () => {
    renderApp(<FederatedButtons intent="sign_up" />);
    expect(await screen.findByRole('button', { name: 'Sign up with Microsoft' })).toBeVisible();
  });

  it('shows nothing, not even the "or" line, when no provider is switched on', async () => {
    const asked = vi.fn();
    server.use(
      http.get('/v1/auth/federated/providers', () => {
        asked();
        return HttpResponse.json({ data: [] });
      }),
    );
    const { container } = renderApp(<FederatedButtons intent="sign_in" />);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(screen.queryByText('or')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('shows the error of a start that failed and lets the person try again', async () => {
    server.use(
      http.post('/v1/auth/federated/:provider/start', () =>
        HttpResponse.json(
          { type: 'about:blank', title: 'Too many', status: 429, code: 'rate-limited' },
          {
            status: 429,
            headers: { 'content-type': 'application/problem+json', 'retry-after': '60' },
          },
        ),
      ),
    );
    renderApp(<FederatedButtons intent="sign_in" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in with Google' }));
    expect(
      await screen.findByText('Too many attempts. Wait a few minutes, then try again.'),
    ).toBeVisible();
    expect(goToProvider).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
  });
});
