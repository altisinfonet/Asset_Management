import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_USABLE_KEYS } from '../../src/auth/api-keys.service.js';
import {
  Client,
  type TenantFixture,
  createTenant,
  createUser,
  dbEnabled,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
} from './support.js';
import { startRegistryApp } from '../registry/support.js';

/**
 * M5-API-01 (ED-75): API keys. A key holds a chosen list of permissions, never more than its owner holds at the time
 * of each request; the secret is shown once and stored hashed; status, owner, missing scopes and last use in the
 * list; revocation and expiry stop it at once; changes made with it are audited as the key, by name.
 */
describe.skipIf(!dbEnabled)('API keys (M5-API-01, ED-75)', () => {
  const tenancy = newTenancy();
  let app: Awaited<ReturnType<typeof startApp>>['app'];
  let T: TenantFixture;

  beforeAll(async () => {
    // the real audit writer: the audit log is read back
    ({ app } = await startRegistryApp());
    T = await createTenant(app, tenancy, 'Keys');
  });
  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
  });

  const keyClient = (secret: string, ip = '10.77.1.2') => {
    const c = new Client(app, ip);
    c.bearer = secret;
    return c;
  };

  it('creates a key whose secret is shown once and stored only as a hash; the list shows owner, status and scopes', async () => {
    const created = await T.admin.post('/v1/api-keys', {
      name: 'Helpdesk sync',
      scopes: ['asset:read', 'asset:checkout', 'asset:read'],
      expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
    });
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.headers.location).toBe(`/v1/api-keys/${created.body.id}`);
    expect(created.body.secret).toMatch(/^[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{43}$/);
    expect(created.body.secret.startsWith(`${created.body.key_prefix}.`)).toBe(true);
    // duplicates dropped, sorted
    expect(created.body.scopes).toEqual(['asset:checkout', 'asset:read']);
    expect(created.body).toMatchObject({
      status: 'active',
      missing_scopes: [],
      owner: { display_name: 'Admin Keys', email: T.adminEmail },
      last_used_at: null,
      last_used_ip: null,
      revoked_at: null,
    });

    // never again: not in the list, not in the single read, not in the audit entry, only a hash in the lookup
    const one = await T.admin.get(`/v1/api-keys/${created.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body.secret).toBeUndefined();
    const list = await T.admin.get('/v1/api-keys');
    expect(list.raw.includes(created.body.secret.split('.')[1])).toBe(false);
    const audit = await T.admin.get(
      `/v1/audit-log?entity_type=api_key&entity_id=${created.body.id}`,
    );
    expect(audit.body.data[0].action).toBe('api_key.created');
    expect(audit.body.data[0].entity_name).toBe('Helpdesk sync');
    expect(audit.raw.includes(created.body.secret.split('.')[1])).toBe(false);
    const lookup = await ownerSql(
      `select encode(key_hash, 'hex') as h from identity.api_key_lookup where api_key_id = $1`,
      [created.body.id],
    );
    expect(lookup.rows[0].h).toHaveLength(64);

    const key = keyClient(created.body.secret);
    expect((await key.get('/v1/assets')).status).toBe(200);
    expect((await key.get('/v1/auth/me')).body.auth.method).toBe('api_key');
  });

  it('refuses an Idempotency-Key (the answer holds the secret), wildcards, apikey:manage and permissions the creator lacks', async () => {
    const idem = await T.admin.post(
      '/v1/api-keys',
      { name: 'x', scopes: ['asset:read'] },
      { headers: { 'idempotency-key': 'key-create-0001' } },
    );
    expect(idem.status).toBe(400);
    expect(idem.body.code).toBe('idempotency-key-invalid');

    const bad = await T.admin.post('/v1/api-keys', {
      name: 'x',
      scopes: ['asset:*', 'apikey:manage', 'asset:read'],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors).toEqual([
      expect.objectContaining({ pointer: '/scopes/0', code: 'invalid' }),
      expect.objectContaining({ pointer: '/scopes/1', code: 'not-allowed' }),
    ]);

    // an Asset manager does not hold apikey:manage at all
    const manager = await createUser(app, T, 'asset_manager', 'keymgr');
    expect(
      (await manager.client.post('/v1/api-keys', { name: 'm', scopes: ['asset:read'] })).status,
    ).toBe(403);

    const past = await T.admin.post('/v1/api-keys', {
      name: 'old',
      scopes: ['asset:read'],
      expires_at: '2020-01-01T00:00:00Z',
    });
    expect(past.status).toBe(422);
    expect(past.body.errors[0].pointer).toBe('/expires_at');
  });

  it("a key is cut down to its owner's permissions at every request: a lost permission answers 403, a disabled owner 401", async () => {
    const owner = await createUser(app, T, 'tenant_admin', 'keyowner');
    const made = await owner.client.post('/v1/api-keys', {
      name: 'Owner bound',
      scopes: ['asset:read', 'webhook:manage'],
    });
    expect(made.status).toBe(201);
    const key = keyClient(made.body.secret);
    expect((await key.get('/v1/webhooks')).status).toBe(200);

    // the owner becomes an Asset manager: no webhook:manage any more
    const cur = await T.admin.get(`/v1/users/${owner.id}`);
    const moved = await T.admin.patch(
      `/v1/users/${owner.id}`,
      { role_assignments: [{ role_id: T.roles.asset_manager }] },
      { headers: { 'if-match': cur.headers.etag as string } },
    );
    expect(moved.status).toBe(200);
    expect((await key.get('/v1/assets')).status).toBe(200);
    expect((await key.get('/v1/webhooks')).status).toBe(403);
    const listed = await T.admin.get(`/v1/api-keys/${made.body.id}`);
    expect(listed.body).toMatchObject({ status: 'active', missing_scopes: ['webhook:manage'] });

    // the owner is deactivated: the key stops (401) and shows as disabled; reactivated, it works again
    const cur2 = await T.admin.get(`/v1/users/${owner.id}`);
    expect(
      (
        await T.admin.patch(
          `/v1/users/${owner.id}`,
          { status: 'disabled' },
          { headers: { 'if-match': cur2.headers.etag as string } },
        )
      ).status,
    ).toBe(200);
    expect((await key.get('/v1/assets')).status).toBe(401);
    expect((await T.admin.get(`/v1/api-keys/${made.body.id}`)).body.status).toBe('disabled');
    const cur3 = await T.admin.get(`/v1/users/${owner.id}`);
    await T.admin.patch(
      `/v1/users/${owner.id}`,
      { status: 'active' },
      { headers: { 'if-match': cur3.headers.etag as string } },
    );
    expect((await key.get('/v1/assets')).status).toBe(200);
  });

  it('records the last use (time and address) at most once a minute', async () => {
    const made = await T.admin.post('/v1/api-keys', { name: 'Last use', scopes: ['asset:read'] });
    const key = keyClient(made.body.secret, '10.77.9.9');
    expect((await key.get('/v1/assets')).status).toBe(200);
    const first = (await T.admin.get(`/v1/api-keys/${made.body.id}`)).body;
    expect(first.last_used_ip).toBe('10.77.9.9');
    expect(first.last_used_at).not.toBeNull();

    // a second request from elsewhere within the minute writes nothing
    expect((await keyClient(made.body.secret, '10.77.9.10').get('/v1/assets')).status).toBe(200);
    const second = (await T.admin.get(`/v1/api-keys/${made.body.id}`)).body;
    expect(second).toMatchObject({ last_used_at: first.last_used_at, last_used_ip: '10.77.9.9' });

    // a minute later (aged in the database) the next request records itself
    await ownerTenantSql(
      T.tenantId,
      `update app.api_key set last_used_at = now() - interval '2 minutes' where id = $1`,
      [made.body.id],
    );
    expect((await keyClient(made.body.secret, '10.77.9.11').get('/v1/assets')).status).toBe(200);
    expect((await T.admin.get(`/v1/api-keys/${made.body.id}`)).body.last_used_ip).toBe(
      '10.77.9.11',
    );
  });

  it('revocation and expiry stop the key at once; the list filters by status', async () => {
    const a = await T.admin.post('/v1/api-keys', { name: 'Revoke me', scopes: ['asset:read'] });
    const b = await T.admin.post('/v1/api-keys', { name: 'Expire me', scopes: ['asset:read'] });
    expect((await keyClient(a.body.secret).get('/v1/assets')).status).toBe(200);

    expect((await T.admin.del(`/v1/api-keys/${a.body.id}`)).status).toBe(204);
    expect((await T.admin.del(`/v1/api-keys/${a.body.id}`)).status).toBe(409);
    expect((await keyClient(a.body.secret).get('/v1/assets')).status).toBe(401);
    const lookup = await ownerSql(`select 1 from identity.api_key_lookup where api_key_id = $1`, [
      a.body.id,
    ]);
    expect(lookup.rowCount).toBe(0);

    await ownerTenantSql(
      T.tenantId,
      `update app.api_key set expires_at = now() - interval '1 second' where id = $1`,
      [b.body.id],
    );
    expect((await keyClient(b.body.secret).get('/v1/assets')).status).toBe(401);

    const ids = (q: string) =>
      T.admin.get(`/v1/api-keys${q}`).then((r) => r.body.data.map((k: { id: string }) => k.id));
    const revoked = await ids('?status=revoked');
    const expired = await ids('?status=expired');
    const active = await ids('?status=active');
    expect(revoked).toContain(a.body.id);
    expect(expired).toContain(b.body.id);
    expect(active).not.toContain(a.body.id);
    expect(active).not.toContain(b.body.id);
    expect((await T.admin.get(`/v1/api-keys/${a.body.id}`)).body.status).toBe('revoked');
    expect((await T.admin.get(`/v1/api-keys/${b.body.id}`)).body.status).toBe('expired');
    expect((await T.admin.get('/v1/api-keys?status=lost')).status).toBe(400);
  });

  it('changes made with a key are audited as the key, and the audit log names the key', async () => {
    const made = await T.admin.post('/v1/api-keys', {
      name: 'Catalogue robot',
      scopes: ['catalog:manage', 'catalog:read'],
    });
    const key = keyClient(made.body.secret);
    const cat = await key.post('/v1/categories', { name: `Robot category ${Date.now()}` });
    expect(cat.status).toBe(201);
    const entries = await T.admin.get(
      `/v1/audit-log?entity_type=category&entity_id=${cat.body.id}`,
    );
    expect(entries.body.data[0]).toMatchObject({
      actor_type: 'api_key',
      actor_ref: made.body.id,
      actor_user_id: null,
      actor_name: 'Catalogue robot',
    });
    const byKind = await T.admin.get('/v1/audit-log?actor_type=api_key');
    expect(byKind.body.data.some((e: { actor_ref: string }) => e.actor_ref === made.body.id)).toBe(
      true,
    );
  });

  it(`at most ${MAX_USABLE_KEYS} keys in use per organisation (409); revoked and expired keys do not count`, async () => {
    const L = await createTenant(app, tenancy, 'KeyLimit');
    const usable = async () =>
      (await L.admin.get('/v1/api-keys?status=active&include_total=true')).body.page.total;
    for (let i = await usable(); i < MAX_USABLE_KEYS; i++) {
      expect(
        (await L.admin.post('/v1/api-keys', { name: `k${i}`, scopes: ['asset:read'] })).status,
      ).toBe(201);
    }
    const over = await L.admin.post('/v1/api-keys', {
      name: 'one too many',
      scopes: ['asset:read'],
    });
    expect(over.status).toBe(409);
    const some = (await L.admin.get('/v1/api-keys?status=active&limit=1')).body.data[0];
    expect((await L.admin.del(`/v1/api-keys/${some.id}`)).status).toBe(204);
    expect(
      (await L.admin.post('/v1/api-keys', { name: 'fits again', scopes: ['asset:read'] })).status,
    ).toBe(201);
  }, 60_000);
});
