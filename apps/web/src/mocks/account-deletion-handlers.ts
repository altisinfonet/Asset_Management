import { http, HttpResponse, type HttpHandler } from 'msw';
import type {
  AccountDeletionConfirmResponse,
  AccountDeletionPreview,
  AccountDeletionResult,
  AccountDeletionStatus,
} from '@/lib/auth/types';
import {
  MOCK_ACCOUNTS,
  MOCK_DELETION_TOKENS,
  MOCK_ORGANISATION_LOGINS,
  MOCK_TENANTS,
  MOCK_TOTP_CODE,
} from './fixtures';
import { problem, requireSession } from './http';
import { mutateRegistry, registry } from './registry-state';
import { loadState, passwordFor, updateState } from './state';

/**
 * Mock of "Delete my account" and an Administrator's Delete account (M6-MOBL-02, ED-80; openapi
 * `getMyAccountDeletion`, `deleteMyAccount`, `confirmAccountDeletion`, `cancelAccountDeletion`,
 * `getUserDeletion`, `deleteUserAccount`, `cancelUserDeletion`). Mock-only rules:
 *  - the seeded Owner (`alice@example.org`) and the enforced-MFA Owner are the only Administrators of their
 *    organisation (`409 last-administrator`); every other account may delete itself;
 *  - one item is checked out to the Asset manager, none to the others;
 *  - a deleted account cannot sign in again in this browser's mock state (the API would erase it after 7 days);
 *  - the mailed links are fixed tokens (`MOCK_DELETION_TOKENS`).
 */

const GRACE_DAYS = 7;
const LAST_ADMINS: readonly string[] = [MOCK_ACCOUNTS.owner, MOCK_ACCOUNTS.mfaEnforced];
const ITEMS_OUT: Readonly<Record<string, number>> = { [MOCK_ACCOUNTS.manager]: 1 };

const eraseAfter = () => new Date(Date.now() + GRACE_DAYS * 86_400_000).toISOString();
const nameOf = (slug: string) => MOCK_TENANTS.find((t) => t.slug === slug)?.name ?? slug;

/** The other organisations of the signed-in email (the mock's Switch organisation logins). */
function othersOf(email: string, currentSlug: string | undefined) {
  const logins = MOCK_ORGANISATION_LOGINS[email] ?? [];
  const current = currentSlug ?? logins[0]?.slug;
  return logins
    .filter((l) => l.slug !== current)
    .map((l) => ({ slug: l.slug, name: nameOf(l.slug), last_administrator: false }));
}

/** Administrators' deletions of other users (by user id), for this page load. */
const adminDeletions = new Map<string, AccountDeletionStatus>();

export const accountDeletionHandlers: HttpHandler[] = [
  http.get('/v1/auth/me/deletion', ({ request }) => {
    const guard = requireSession(request);
    if (!guard.ok) return guard.response;
    const email = guard.user.email.toLowerCase();
    const session = loadState().session;
    return HttpResponse.json<AccountDeletionPreview>({
      last_administrator: LAST_ADMINS.includes(email),
      mfa_required: guard.user.mfa,
      items_checked_out: ITEMS_OUT[email] ?? 0,
      grace_days: GRACE_DAYS,
      other_organisations: othersOf(email, session?.tenantSlug),
    });
  }),

  http.post('/v1/auth/me/deletion', async ({ request }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const email = guard.user.email.toLowerCase();
    const body = (await request.json().catch(() => null)) as {
      password?: unknown;
      totp_code?: unknown;
      all_organisations?: unknown;
    } | null;
    if (!body || typeof body.password !== 'string' || !body.password) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/password', message: 'is required' }],
      });
    }
    if (LAST_ADMINS.includes(email)) {
      return problem(409, 'last-administrator', 'Last administrator', {
        detail:
          'You are the only active Administrator of this organisation. Make someone else Administrator first, or ask support to delete the organisation.',
      });
    }
    let ok = body.password === passwordFor(email);
    if (ok && guard.user.mfa) {
      if (typeof body.totp_code !== 'string') {
        return problem(422, 'validation', 'Validation failed', {
          detail: 'This account has two-factor authentication: send a current TOTP code too.',
          errors: [{ pointer: '/totp_code', message: 'Enter the 6-digit code.', code: 'required' }],
        });
      }
      ok = body.totp_code.replace(/\s+/g, '') === MOCK_TOTP_CODE;
    }
    if (!ok) {
      return problem(403, 'reauth-failed', 'Re-authentication failed', {
        detail: 'The password or code you sent to confirm this action is incorrect.',
      });
    }
    const session = loadState().session;
    const others = body.all_organisations === true ? othersOf(email, session?.tenantSlug) : [];
    updateState((state) => {
      state.deletedAccounts = [...(state.deletedAccounts ?? []), email];
      state.session = undefined;
    });
    return HttpResponse.json<AccountDeletionResult>(
      {
        status: 'scheduled',
        erase_after: eraseAfter(),
        items_checked_out: ITEMS_OUT[email] ?? 0,
        other_organisations: others.map((o) => ({
          slug: o.slug,
          name: o.name,
          outcome: 'confirmation_sent' as const,
        })),
      },
      { status: 202 },
    );
  }),

  http.post('/v1/auth/account-deletion/confirm', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as {
      token?: string;
      method?: string;
      code?: string;
    } | null;
    const token = body?.token ?? '';
    if (token === MOCK_DELETION_TOKENS.confirmExpired) {
      return problem(410, 'token-expired', 'Token expired');
    }
    if (token === MOCK_DELETION_TOKENS.confirmLastAdmin) {
      return problem(409, 'last-administrator', 'Last administrator');
    }
    if (token !== MOCK_DELETION_TOKENS.confirm || loadState().usedTokens.includes(token)) {
      return problem(404, 'token-invalid', 'Token invalid');
    }
    if (body?.code === undefined) {
      return HttpResponse.json<AccountDeletionConfirmResponse>({
        status: 'mfa_required',
        mfa: { methods: ['totp', 'recovery_code'] },
      });
    }
    if (body.code.replace(/\s+/g, '') !== MOCK_TOTP_CODE) {
      return problem(422, 'mfa-invalid-code', 'The code is not valid', {
        errors: [{ pointer: '/code', message: 'The code is incorrect.', code: 'mfa-invalid-code' }],
      });
    }
    updateState((state) => {
      state.usedTokens.push(token);
    });
    return HttpResponse.json<AccountDeletionConfirmResponse>({
      status: 'scheduled',
      erase_after: eraseAfter(),
      organisation: { name: MOCK_TENANTS[1].name },
    });
  }),

  http.post('/v1/auth/account-deletion/cancel', async ({ request }) => {
    const body = (await request.json().catch(() => null)) as { token?: string } | null;
    const token = body?.token ?? '';
    if (token === MOCK_DELETION_TOKENS.cancelExpired) {
      return problem(410, 'token-expired', 'Token expired');
    }
    if (token !== MOCK_DELETION_TOKENS.cancel || loadState().usedTokens.includes(token)) {
      return problem(404, 'token-invalid', 'Token invalid');
    }
    updateState((state) => {
      state.usedTokens.push(token);
      state.deletedAccounts = [];
    });
    return HttpResponse.json({ status: 'cancelled', organisation: { name: MOCK_TENANTS[0].name } });
  }),

  // ---- an Administrator deletes another person's account (Settings > Users)
  http.get('/v1/users/:id/deletion', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'user:read' });
    if (!guard.ok) return guard.response;
    const found = adminDeletions.get(String(params.id));
    return found ? HttpResponse.json(found) : problem(404, 'not-found', 'Not found');
  }),

  http.post('/v1/users/:id/deletion', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'user:manage' });
    if (!guard.ok) return guard.response;
    const user = registry().users.find((u) => u.id === params.id && !u.archived_at);
    if (!user) return problem(404, 'not-found', 'Not found');
    if (user.email.toLowerCase() === guard.user.email.toLowerCase()) {
      return problem(409, 'conflict', 'Conflict', {
        detail: 'To delete your own account use Delete my account.',
      });
    }
    if (adminDeletions.has(user.id)) {
      return problem(409, 'conflict', 'Conflict', {
        detail: 'This account is already being deleted.',
      });
    }
    if (user.status === 'invited') {
      return problem(409, 'conflict', 'Conflict', {
        detail: 'This account was never taken up: revoke the invitation instead.',
      });
    }
    const status: AccountDeletionStatus = {
      status: 'scheduled',
      requested_by: 'administrator',
      requested_at: new Date().toISOString(),
      erase_after: eraseAfter(),
      items_checked_out: 0,
    };
    adminDeletions.set(user.id, status);
    mutateRegistry((data) => {
      const target = data.users.find((u) => u.id === user.id)!;
      target.status = 'disabled';
      target._v += 1;
    });
    return HttpResponse.json(status, { status: 202 });
  }),

  http.delete('/v1/users/:id/deletion', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'user:manage' });
    if (!guard.ok) return guard.response;
    const id = String(params.id);
    if (!adminDeletions.has(id)) {
      return problem(404, 'not-found', 'Not found', {
        detail: 'No deletion is scheduled for this account.',
      });
    }
    adminDeletions.delete(id);
    mutateRegistry((data) => {
      const target = data.users.find((u) => u.id === id);
      if (target) {
        target.status = 'active';
        target._v += 1;
      }
    });
    return new HttpResponse(null, { status: 204 });
  }),
];
