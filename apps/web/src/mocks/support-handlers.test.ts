import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { authApi } from '@/lib/auth/auth-api';
import { operatorApi, setOperatorCsrfToken } from '@/lib/operator/api';
import { operatorSupportApi } from '@/lib/operator/support';
import { supportAccessApi } from '@/lib/support/api';
import { getApi } from '@/lib/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from './fixtures';
import { MOCK_ORGANISATIONS } from './operator-state';
import { supportRefusal } from './support-handlers';
import { SUPPORT_DENIED_PERMISSIONS, mutateSupport, supportState } from './support-state';
import { loadState, resetMockState } from './state';

/**
 * The support console's mock (ED-82) follows the contract: Settings > Support access (grant, replace,
 * revoke, activity), the operator console's grants and Start support session (the code again, a
 * grant in force), and support mode (the support principal, read-only refusals, the deny-list, sign-out).
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const codeOf = (err: ApiError) => (err.body as { code: string }).code;

async function signInOperator() {
  await operatorApi.login({
    email: MOCK_OPERATOR.email,
    password: MOCK_OPERATOR.password,
    code: MOCK_OPERATOR.code,
  });
}

describe('mock support console', () => {
  beforeEach(() => {
    resetMockState();
    window.localStorage.clear();
    setOperatorCsrfToken(undefined);
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('grants, replaces and revokes support access; the operator sees only the grant in force', async () => {
    await authApi.getMe();
    const before = await supportAccessApi.get();
    expect(before.active).toBeNull();
    expect(before.sessions).toHaveLength(0);
    const first = await supportAccessApi.grant({ duration: '1h', level: 'read_only' });
    expect(first.status).toBe('active');
    const second = await supportAccessApi.grant({
      duration: '7d',
      level: 'allow_changes',
      note: 'HD-1',
    });
    const after = await supportAccessApi.get();
    expect(after.active?.id).toBe(second.id);
    expect(after.grants.find((g) => g.id === first.id)?.status).toBe('replaced');

    await signInOperator();
    const grants = await operatorSupportApi.grants();
    // (the seed's other grant, Stark Logistics', is listed too: 0.6.7)
    expect(grants).toEqual([
      expect.objectContaining({ organisation_id: MOCK_ORGANISATIONS.acme, level: 'allow_changes' }),
      expect.objectContaining({ organisation_id: MOCK_ORGANISATIONS.stark, level: 'read_only' }),
    ]);

    await supportAccessApi.revoke();
    expect((await supportAccessApi.get()).active).toBeNull();
    expect(codeOf(await fails(supportAccessApi.revoke()))).toBe('not-found');
    expect((await operatorSupportApi.grants()).map((g) => g.organisation_id)).toEqual([
      MOCK_ORGANISATIONS.stark,
    ]);
  });

  it('starts a session only with a grant and the right code, then answers as the support principal', async () => {
    await authApi.getMe();
    await signInOperator();
    // no grant: no way in
    const refused = await fails(
      operatorSupportApi.start(MOCK_ORGANISATIONS.acme, { code: MOCK_OPERATOR.code, reason: 'x' }),
    );
    expect(refused.status).toBe(403);
    expect(codeOf(refused)).toBe('support-access-not-granted');
    await supportAccessApi.grant({ duration: '24h', level: 'read_only', note: 'HD-2' });
    const wrong = await fails(
      operatorSupportApi.start(MOCK_ORGANISATIONS.acme, { code: '000000', reason: 'HD-2' }),
    );
    expect(codeOf(wrong)).toBe('mfa-invalid-code');
    // another organisation has no grant
    const other = await fails(
      operatorSupportApi.start(MOCK_ORGANISATIONS.globex, {
        code: MOCK_OPERATOR.code,
        reason: 'HD-2',
      }),
    );
    expect(codeOf(other)).toBe('support-access-not-granted');

    const session = await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-2: labels',
    });
    expect(session.status).toBe('active');
    expect(new Date(session.expires_at).getTime() - Date.now()).toBeLessThanOrEqual(3_600_000);

    const me = await authApi.getMe();
    expect(me.auth.method).toBe('support');
    expect(me.support).toMatchObject({
      operator_name: MOCK_OPERATOR.displayName,
      organisation_name: 'Acme Schools',
      level: 'read_only',
      reason: 'HD-2: labels',
    });
    for (const denied of SUPPORT_DENIED_PERMISSIONS) expect(me.permissions).not.toContain(denied);

    // reading works and is recorded; a write is refused as read-only; the deny-list is refused
    await getApi().http.GET('/v1/assets');
    const write = await fails(
      getApi().http.POST('/v1/locations', { body: { name: 'Room 9' } as never }),
    );
    expect(write.status).toBe(403);
    expect(codeOf(write)).toBe('support-read-only');
    const denied = await fails(supportAccessApi.get());
    expect(codeOf(denied)).toBe('support-not-allowed');
    const activity = supportState().activity[session.id] ?? [];
    expect(activity.map((a) => a.refused)).toEqual(
      expect.arrayContaining(['support-read-only', 'support-not-allowed']),
    );
    expect(activity.some((a) => a.path === '/v1/assets' && a.status === 200)).toBe(true);

    // sign-out ends it and gives the Administrator's own session back
    await authApi.logout();
    expect(supportState().current).toBeUndefined();
    expect(supportState().sessions[0]?.status).toBe('ended');
    expect(loadState().session?.id).not.toBe('sess-support');
    expect((await authApi.getMe()).auth.method).toBe('session');
  });

  it('a revoked grant ends the session: the next request is 401 support-session-ended', async () => {
    await authApi.getMe();
    await supportAccessApi.grant({ duration: '1h', level: 'allow_changes' });
    await signInOperator();
    const session = await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-3',
    });
    // the operator ends it from the console of this browser: its support cookie goes with it
    await operatorSupportApi.end(session.id);
    expect((await operatorSupportApi.sessions())[0]?.status).toBe('ended');
    expect((await authApi.getMe()).auth.method).toBe('session');

    // a new session, then the organisation revokes the grant (in the Administrator's own browser)
    await operatorSupportApi.start(MOCK_ORGANISATIONS.acme, {
      code: MOCK_OPERATOR.code,
      reason: 'HD-3 again',
    });
    expect((await authApi.getMe()).auth.method).toBe('support');
    mutateSupport((state) => {
      const grant = state.grants[0]!;
      grant.status = 'revoked';
      grant.end_reason = 'revoked';
      grant.ended_at = new Date().toISOString();
    });
    const err = await fails(authApi.getMe());
    expect(err.status).toBe(401);
    expect(codeOf(err)).toBe('support-session-ended');
    // sign-out still clears it
    await authApi.logout();
    expect((await authApi.getMe()).auth.method).toBe('session');
  });

  it('refuses writes of a read-only session and the deny-list of every session', () => {
    expect(supportRefusal('POST', '/v1/assets', 'read_only')).toBe('support-read-only');
    expect(supportRefusal('POST', '/v1/assets', 'allow_changes')).toBeNull();
    expect(supportRefusal('GET', '/v1/assets', 'read_only')).toBeNull();
    expect(supportRefusal('GET', '/v1/api-keys', 'allow_changes')).toBe('support-not-allowed');
    expect(supportRefusal('GET', '/v1/auth/sessions', 'read_only')).toBe('support-not-allowed');
    expect(supportRefusal('PATCH', '/v1/users/x', 'allow_changes')).toBe('support-not-allowed');
    expect(supportRefusal('GET', '/v1/users', 'allow_changes')).toBeNull();
    expect(supportRefusal('GET', '/v1/plan', 'read_only')).toBeNull();
    expect(supportRefusal('POST', '/v1/licenses/x/reveal-key', 'allow_changes')).toBe(
      'support-not-allowed',
    );
  });
});
