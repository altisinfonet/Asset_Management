import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { getCsrfToken } from '@/lib/auth/http';
import { getOperatorCsrfToken, operatorApi, setOperatorCsrfToken } from '@/lib/operator/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from './fixtures';
import { MOCK_ORGANISATIONS, MOCK_SUPPORT_SESSION, operatorState } from './operator-state';

/**
 * The operator mock endpoints follow docs/engineering/openapi.yaml (tag Operator) and
 * apps/api/src/operator: one 401 for any wrong sign-in value, its own session and CSRF token, the
 * organisation rules (409 on a taken slug, on resend after acceptance, on the wrong status) and an
 * audit log of every attempt with a cursor.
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

const signIn = () =>
  operatorApi.login({
    email: MOCK_OPERATOR.email,
    password: MOCK_OPERATOR.password,
    code: MOCK_OPERATOR.code,
  });

describe('mock operator sign-in', () => {
  beforeEach(() => setOperatorCsrfToken(undefined));

  it('answers any wrong value with the same 401 and records the failed attempt', async () => {
    const wrong = [
      { email: MOCK_OPERATOR.email, password: 'nope', code: MOCK_OPERATOR.code },
      { email: MOCK_OPERATOR.email, password: MOCK_OPERATOR.password, code: '000000' },
      { email: 'ghost@example.org', password: MOCK_OPERATOR.password, code: MOCK_OPERATOR.code },
    ];
    for (const body of wrong) {
      const err = await fails(operatorApi.login(body));
      expect(err.status).toBe(401);
      expect((err.body as { code: string }).code).toBe('invalid-credentials');
    }
    const failed = operatorState().audit.filter(
      (e) => e.action === 'operator.login' && e.outcome === 'failed',
    );
    expect(failed.map((e) => e.operator_email)).toContain('ghost@example.org');
    expect(failed).toHaveLength(3 + 1); // and the seeded failed sign-in
  });

  it('requires the 6-digit code (422) and throttles the locked address (429)', async () => {
    expect(
      (await fails(operatorApi.login({ email: MOCK_OPERATOR.email, password: 'x', code: '12' })))
        .status,
    ).toBe(422);
    const locked = await fails(
      operatorApi.login({ email: MOCK_OPERATOR.lockedEmail, password: 'x', code: '123456' }),
    );
    expect(locked.status).toBe(429);
    expect(locked.retryAfterSeconds).toBe(90);
  });

  it('signs in with its own CSRF token, leaves the tenant one alone, and signs out', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    expect((await fails(operatorApi.me())).status).toBe(401);
    const session = await signIn();
    expect(session.operator.email).toBe(MOCK_OPERATOR.email);
    expect(getOperatorCsrfToken()).toBe(session.csrf_token);
    expect(getCsrfToken()).toBe('csrf-test');
    expect((await operatorApi.me()).csrf_token).toBe(session.csrf_token);

    await operatorApi.logout();
    expect(getOperatorCsrfToken()).toBeUndefined();
    expect((await fails(operatorApi.me())).status).toBe(401);
    expect(operatorState().audit[0]?.action).toBe('operator.logout');
  });

  it('refuses a mutation without the operator CSRF token', async () => {
    await signIn();
    setOperatorCsrfToken('csrf-test');
    const err = await fails(operatorApi.suspend(MOCK_ORGANISATIONS.acme));
    expect(err.status).toBe(403);
    expect((err.body as { code: string }).code).toBe('csrf-invalid');
  });
});

describe('mock operator organisations', () => {
  beforeEach(async () => {
    setOperatorCsrfToken(undefined);
    await signIn();
  });

  it('lists the seeded organisations newest first, with counts and a search on name and slug', async () => {
    const all = await operatorApi.organisations();
    expect(all.map((o) => o.name)).toEqual(['Initech Labs', 'Globex Clinics', 'Acme Schools']);
    expect(all[0]).toMatchObject({
      status: 'active',
      owner_status: 'invited',
      plan: { key: 'free', name: 'Free' },
    });
    expect(all[1]?.status).toBe('suspended');
    expect((await operatorApi.organisations('ACME')).map((o) => o.slug)).toEqual(['acme-schools']);
    expect((await operatorApi.organisations('globex-cl')).map((o) => o.name)).toEqual([
      'Globex Clinics',
    ]);
  });

  it('creates with a derived slug, refuses a taken slug (409) and bad input (422)', async () => {
    const created = await operatorApi.createOrganisation({
      name: 'Umbrella Health',
      owner_email: 'Ada@Umbrella.example',
    });
    expect(created).toMatchObject({
      slug: 'umbrella-health',
      status: 'active',
      owner_email: 'ada@umbrella.example',
      owner_status: 'invited',
      users: 1,
      active_assets: 0,
    });
    const taken = await fails(
      operatorApi.createOrganisation({
        name: 'Other',
        owner_email: 'a@b.example',
        slug: 'acme-schools',
      }),
    );
    expect(taken.status).toBe(409);
    expect((taken.body as { code: string }).code).toBe('conflict');
    const bad = await fails(operatorApi.createOrganisation({ name: '', owner_email: 'nope' }));
    expect(bad.status).toBe(422);
    expect(
      (bad.body as { errors: Array<{ pointer: string }> }).errors.map((e) => e.pointer),
    ).toEqual(['/name', '/owner_email']);
    const events = operatorState().audit.filter((e) => e.action === 'operator.organisation.create');
    expect(events.map((e) => e.outcome).slice(0, 2)).toEqual(['failed', 'succeeded']);
  });

  it('resends only a pending invitation of an active organisation', async () => {
    await operatorApi.resendInvitation(MOCK_ORGANISATIONS.initech);
    expect((await fails(operatorApi.resendInvitation(MOCK_ORGANISATIONS.acme))).status).toBe(409);
    expect((await fails(operatorApi.resendInvitation(MOCK_ORGANISATIONS.globex))).status).toBe(409);
    expect(
      (await fails(operatorApi.resendInvitation('0190a6b2-0000-7000-8000-000000000999'))).status,
    ).toBe(404);
  });

  it('suspends and reactivates from the right state only, with the reason in the log', async () => {
    const suspended = await operatorApi.suspend(MOCK_ORGANISATIONS.acme, 'Abuse report');
    expect(suspended.status).toBe('suspended');
    expect(operatorState().audit[0]).toMatchObject({
      action: 'operator.organisation.suspend',
      outcome: 'succeeded',
      organisation_name: 'Acme Schools',
      detail: { reason: 'Abuse report' },
    });
    expect((await fails(operatorApi.suspend(MOCK_ORGANISATIONS.acme))).status).toBe(409);
    expect((await operatorApi.reactivate(MOCK_ORGANISATIONS.acme)).status).toBe('active');
    expect((await fails(operatorApi.reactivate(MOCK_ORGANISATIONS.acme))).status).toBe(409);
  });

  it('pages the audit log with a cursor and filters it by organisation', async () => {
    const first = await operatorApi.auditEvents({ limit: 2 });
    expect(first.data).toHaveLength(2);
    expect(first.page.has_more).toBe(true);
    expect(first.data[0]?.action).toBe('operator.login'); // the sign-in of beforeEach
    const second = await operatorApi.auditEvents({ limit: 2, cursor: first.page.next_cursor! });
    expect(second.data.map((e) => e.id)).not.toContain(first.data[0]?.id);
    const all = await operatorApi.auditEvents({ limit: 200 });
    expect(all.page).toEqual({ next_cursor: null, has_more: false });
    expect(all.data).toHaveLength(28 + 1); // the seed (22 of them a support session) and this sign-in

    const globex = await operatorApi.auditEvents({ organisation_id: MOCK_ORGANISATIONS.globex });
    expect(globex.data.map((e) => e.action)).toEqual([
      'operator.organisation.contract_reminder',
      'operator.organisation.plan_set',
      'operator.organisation.suspend',
    ]);
  });

  it('filters, groups a support session into one entry and lists the operators, like the API', async () => {
    const grouped = await operatorApi.auditEvents({ limit: 200, group: 'support_session' });
    expect(grouped.data).toHaveLength(29 - 20 + 1);
    const group = grouped.data.find((e) => e.group);
    expect(group?.group).toMatchObject({
      kind: 'support_session',
      session_id: MOCK_SUPPORT_SESSION,
      count: 20,
      failed: 1,
    });
    expect(group?.at).toBe(group?.group?.last_at);
    const refused = await operatorApi.auditEvents({
      outcome: 'failed',
      action: 'operator.support.request',
    });
    expect(refused.data.map((e) => e.detail.refused)).toEqual(['support-read-only']);
    const session = await operatorApi.auditEvents({ support_session_id: MOCK_SUPPORT_SESSION });
    expect(session.data).toHaveLength(22);
    const old = await operatorApi.auditEvents({
      to: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    });
    expect(old.data.map((e) => e.action)).toEqual([
      'operator.organisation.suspend',
      'operator.login',
      'operator.login',
    ]);
    const operators = await operatorApi.operators();
    expect(operators.map((o) => o.email)).toContain(MOCK_OPERATOR.email);
  });
});
