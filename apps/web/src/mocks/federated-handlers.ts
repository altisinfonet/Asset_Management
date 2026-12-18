import { http, HttpResponse, type HttpHandler } from 'msw';
import type { LoginResponse } from '@/lib/auth/types';
import { MOCK_ACCOUNTS, MOCK_TOTP_CODE } from './fixtures';
import { startSession } from './handlers';
import { problem, requireSession } from './http';
import { resumedSignup } from './plan-handlers';
import { findUser, loadState, newId, passwordFor, updateState } from './state';

type Provider = 'google' | 'microsoft';
const NAMES: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' };

/**
 * The mock's stand-in for Google and Microsoft (ED-98). There is no provider page: "start" answers the app's own
 * callback page with a mock code, as if the person had signed in at the provider at once.
 *  - Google is the account of {@link MOCK_ACCOUNTS.owner} with a verified email: it signs in (two-step verification
 *    first when that account has it).
 *  - Microsoft is a new person whose email Microsoft verified ({@link MOCK_FEDERATED.newPerson}): the sign-up form
 *    (`signup_details_required`), then `POST /v1/signup/federated` answers the "Create your organisation" step.
 * Account > Security lists, links (the password or the TOTP code first) and unlinks, per signed-in email.
 */
export const MOCK_FEDERATED = {
  newPerson: 'new.person@contoso.example',
  newPersonName: 'Nadia Novak',
  ticket: 'fx.mock-federated-ticket-0000000000',
} as const;

const isProvider = (value: unknown): value is Provider =>
  value === 'google' || value === 'microsoft';

const notFound = () =>
  problem(404, 'not-found', 'Not found', { detail: 'This sign-in provider is not available.' });

function callbackUrl(request: Request, provider: Provider, kind: 'signin' | 'link'): string {
  const origin = new URL(request.url).origin;
  return `${origin}/auth/callback/${provider}/?code=mock-${kind}-${provider}&state=mock-state-${newId('st')}`;
}

function signInAs(email: string): Response {
  const user = findUser(email);
  if (!user) return problem(401, 'federated-not-linked', 'Not linked');
  if (user.mfa) {
    const challengeId = newId('chal');
    updateState((state) => {
      state.challenges[challengeId] = email;
    });
    return HttpResponse.json<LoginResponse>({
      status: 'mfa_required',
      mfa: { challenge_id: challengeId, methods: ['totp', 'recovery_code'] },
    });
  }
  return HttpResponse.json(startSession(user, false));
}

export const federatedHandlers: HttpHandler[] = [
  http.get('/v1/auth/federated/providers', () =>
    HttpResponse.json({
      data: [
        { id: 'google', name: 'Google' },
        { id: 'microsoft', name: 'Microsoft' },
      ],
    }),
  ),

  http.post('/v1/auth/federated/:provider/start', ({ request, params }) => {
    if (!isProvider(params.provider)) return notFound();
    return HttpResponse.json({
      provider: params.provider,
      authorization_url: callbackUrl(request, params.provider, 'signin'),
    });
  }),

  http.post('/v1/auth/federated/callback', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      provider?: unknown;
      code?: unknown;
      state?: unknown;
    } | null;
    if (!body || !isProvider(body.provider) || typeof body.code !== 'string') {
      return problem(400, 'federated-state-invalid', 'Sign-in expired');
    }
    if (!body.code.startsWith('mock-signin-')) {
      return problem(400, 'federated-state-invalid', 'Sign-in expired');
    }
    if (body.provider === 'google') return signInAs(MOCK_ACCOUNTS.owner);
    return HttpResponse.json<LoginResponse>({
      status: 'signup_details_required',
      federated: {
        provider: 'microsoft',
        ticket: MOCK_FEDERATED.ticket,
        ticket_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        email: MOCK_FEDERATED.newPerson,
        display_name: MOCK_FEDERATED.newPersonName,
      },
    });
  }),

  http.post('/v1/auth/federated/continue', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as { ticket?: unknown } | null;
    if (body?.ticket !== MOCK_FEDERATED.ticket) {
      return problem(400, 'federated-state-invalid', 'Sign-in expired');
    }
    return signInAs(MOCK_ACCOUNTS.owner);
  }),

  http.post('/v1/signup/federated', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      ticket?: unknown;
      display_name?: unknown;
      password?: unknown;
      accept_terms?: unknown;
    } | null;
    if (body?.ticket !== MOCK_FEDERATED.ticket) {
      return problem(401, 'federated-token-invalid', 'The sign-in expired');
    }
    const errors: Array<{ pointer: string; message: string; code?: string }> = [];
    if (typeof body.display_name !== 'string' || !body.display_name.trim()) {
      errors.push({ pointer: '/display_name', message: 'Enter your name.' });
    }
    if (typeof body.password !== 'string' || body.password.length < 12) {
      errors.push({
        pointer: '/password',
        message: 'Use at least 12 characters.',
        code: 'too-short',
      });
    }
    if (body.accept_terms !== true) {
      errors.push({ pointer: '/accept_terms', message: 'Agree to the Terms to continue.' });
    }
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    return HttpResponse.json(resumedSignup(MOCK_FEDERATED.newPerson, String(body.display_name)));
  }),

  // ---- Account > Security

  http.get('/v1/auth/federated-identities', ({ request }) => {
    const guard = requireSession(request);
    if (!guard.ok) return guard.response;
    return HttpResponse.json({ data: loadState().federatedLinks?.[guard.user.email] ?? [] });
  }),

  http.post('/v1/auth/federated-identities/:provider/start', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    if (!isProvider(params.provider)) return notFound();
    const body = (await request.json().catch(() => null)) as {
      password?: unknown;
      totp_code?: unknown;
    } | null;
    const ok =
      typeof body?.password === 'string'
        ? body.password === passwordFor(guard.user.email)
        : String(body?.totp_code ?? '').replace(/\s+/g, '') === MOCK_TOTP_CODE;
    if (!ok) {
      return problem(403, 'reauth-failed', 'The password or code is incorrect', {
        detail: 'The password or code you sent to confirm this action is incorrect.',
      });
    }
    return HttpResponse.json({
      provider: params.provider,
      authorization_url: callbackUrl(request, params.provider, 'link'),
    });
  }),

  http.post('/v1/auth/federated-identities/:provider', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    if (!isProvider(params.provider)) return notFound();
    const provider = params.provider;
    const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
    if (body?.code !== `mock-link-${provider}`) {
      return problem(400, 'federated-state-invalid', 'Link expired');
    }
    const email = guard.user.email;
    const links = loadState().federatedLinks?.[email] ?? [];
    if (!links.some((l) => l.provider === provider)) {
      updateState((state) => {
        state.federatedLinks ??= {};
        state.federatedLinks[email] = [
          ...links,
          {
            provider,
            email: provider === 'google' ? email : `${email.split('@')[0]}@outlook.example`,
            linked_via: 'account',
            linked_at: new Date().toISOString(),
          },
        ];
      });
    }
    return HttpResponse.json({ data: loadState().federatedLinks?.[email] ?? [] });
  }),

  http.delete('/v1/auth/federated-identities/:provider', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const email = guard.user.email;
    const links = loadState().federatedLinks?.[email] ?? [];
    if (!links.some((l) => l.provider === params.provider)) {
      return problem(404, 'not-found', 'Not linked', {
        detail: `${NAMES[params.provider as Provider] ?? 'This provider'} is not linked.`,
      });
    }
    updateState((state) => {
      state.federatedLinks ??= {};
      state.federatedLinks[email] = links.filter((l) => l.provider !== params.provider);
    });
    return new HttpResponse(null, { status: 204 });
  }),
];
