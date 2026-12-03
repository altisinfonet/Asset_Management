import { http, HttpResponse, type HttpHandler } from 'msw';
import type {
  OrganisationChoice,
  SwitchOrganisationRequest,
  SwitchOrganisationResponse,
} from '@/lib/auth/types';
import { MOCK_ORGANISATION_LOGINS, MOCK_TENANTS, MOCK_TOTP_CODE } from './fixtures';
import { problem, requireSession } from './http';
import {
  availableRecoveryCodes,
  findUser,
  loadState,
  newId,
  updateState,
  type MockSession,
} from './state';

/**
 * Mock of Switch organisation (M4-TOPS-02, ED-59; openapi `listMyOrganisations`, `switchOrganisation`):
 * the organisations of `MOCK_ORGANISATION_LOGINS`, a new session (new id and CSRF token) for the
 * target, the target login's own code when it has one (`123456` or an unused recovery code), `404` for
 * an organisation without a login, `409` for the current one. Mock-only.
 */

const TENANT_IDS = ['0190a6b2-0000-7000-8000-0000000000aa', '0190a6b2-0000-7000-8000-0000000000bb'];

/** The organisation a session was moved to (absent: the account's default, as before M4-TOPS-02). */
export function sessionOrganisation(
  session: MockSession | undefined,
): { id: string; slug: string; name: string } | undefined {
  if (!session?.tenantSlug || !MOCK_ORGANISATION_LOGINS[session.email]) return undefined;
  const index = MOCK_TENANTS.findIndex((t) => t.slug === session.tenantSlug);
  if (index < 0) return undefined;
  return {
    id: TENANT_IDS[index]!,
    slug: MOCK_TENANTS[index]!.slug,
    name: MOCK_TENANTS[index]!.name,
  };
}

function nameOf(slug: string): string {
  return MOCK_TENANTS.find((t) => t.slug === slug)?.name ?? slug;
}

function organisationsOf(session: MockSession): OrganisationChoice[] {
  const logins = MOCK_ORGANISATION_LOGINS[session.email];
  const user = findUser(session.email);
  if (!logins) {
    return [
      {
        slug: 'acme',
        name: user?.tenantName ?? MOCK_TENANTS[0].name,
        current: true,
        mfa_required: false,
      },
    ];
  }
  const currentSlug = session.tenantSlug ?? logins[0]!.slug;
  const current = logins.find((l) => l.slug === currentSlug) ?? logins[0]!;
  const others = logins
    .filter((l) => l.slug !== current.slug)
    .map((l) => ({ slug: l.slug, name: nameOf(l.slug), current: false, mfa_required: l.mfa }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [
    { slug: current.slug, name: nameOf(current.slug), current: true, mfa_required: false },
    ...others,
  ];
}

export const orgSwitchHandlers: HttpHandler[] = [
  http.get('/v1/auth/organisations', ({ request }) => {
    const guard = requireSession(request);
    if (!guard.ok) return guard.response;
    const session = loadState().session!;
    return HttpResponse.json({ data: organisationsOf(session) });
  }),

  http.post('/v1/auth/switch', async ({ request }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const session = loadState().session!;
    const body = (await request
      .json()
      .catch(() => null)) as Partial<SwitchOrganisationRequest> | null;
    if (
      !body?.tenant_slug ||
      typeof body.tenant_slug !== 'string' ||
      (body.method === undefined) !== (body.code === undefined)
    ) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: body?.tenant_slug ? '/code' : '/tenant_slug', message: 'is required' }],
      });
    }
    const organisations = organisationsOf(session);
    const target = organisations.find((o) => o.slug === body.tenant_slug);
    if (target?.current) {
      return problem(409, 'conflict', 'Conflict', {
        detail: 'You are already signed in to this organisation.',
      });
    }
    if (!target) {
      return problem(404, 'not-found', 'Not found', {
        detail: 'You have no sign-in in that organisation.',
      });
    }
    let mfaVerified = false;
    if (target.mfa_required) {
      if (body.method === undefined || body.code === undefined) {
        return HttpResponse.json<SwitchOrganisationResponse>({
          status: 'mfa_required',
          mfa: { methods: ['totp', 'recovery_code'] },
        });
      }
      const code = body.code.replace(/\s+/g, '');
      const valid =
        body.method === 'totp'
          ? code === MOCK_TOTP_CODE
          : availableRecoveryCodes().includes(code.toUpperCase());
      if (!valid) {
        return problem(422, 'mfa-invalid-code', 'The code is not valid', {
          detail: 'The verification code is incorrect or was already used.',
          errors: [
            { pointer: '/code', message: 'The code is incorrect.', code: 'mfa-invalid-code' },
          ],
        });
      }
      if (body.method === 'recovery_code') {
        updateState((state) => {
          state.usedRecoveryCodes.push(code.toUpperCase());
        });
      }
      mfaVerified = true;
    }
    const csrf = newId('csrf');
    updateState((state) => {
      state.session = {
        id: newId('sess'),
        email: session.email,
        csrf,
        mfaVerified,
        limited: false,
        createdAt: new Date().toISOString(),
        tenantSlug: target.slug,
      };
    });
    const user = findUser(session.email)!;
    return HttpResponse.json<SwitchOrganisationResponse>({
      status: 'authenticated',
      csrf_token: csrf,
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        status: 'active',
        role_assignments: [],
        mfa_enabled: mfaVerified,
      },
      tenant: { slug: target.slug, name: target.name },
    });
  }),
];
