import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditRoles, withOwnerClient } from '../../src/db/maintenance.js';
import { insertSecurityEvent } from '../../src/identity/identity-lookup.service.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { erasePerson, purgeTenant } from '../../src/retention/index.js';
import { ownerSql } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  defaultStatusId,
  insertAssets,
  newTenancy,
  ownerTenantSql,
  seedBasics,
  startRegistryApp,
} from '../registry/support.js';
import {
  dbEnabled,
  env,
  mode,
  newIdentity,
  schemaLintViolations,
  sqlState,
  withClient,
} from '../support/db.js';
import { newPerson } from './support.js';

/**
 * V1.1-6, ED-109 (migration 1080): the data layer of the receiver's confirmation. The new columns of
 * `app.assignment` and their checks, the three new history events, the link table `identity.receipt_token` (only the
 * sign-in and the retention role reach it), the retention role's erasure and purge of both, and the role audit.
 */
describe.skipIf(!dbEnabled || !env.retentionUrl)(`receiver's confirmation data (${mode})`, () => {
  const tenancy = newTenancy();
  const retention = newTenancy(env.retentionUrl!, 3);
  const identity = newIdentity();
  const storage = new FakeStorageAdapter();
  const actor = { subject: 'e2e' };
  let app: App;

  interface Custody {
    tenant: TenantFixture;
    personId: string;
    assetId: string;
    assignmentId: string;
  }
  let erased: Custody;
  let kept: Custody;
  let purged: Custody;

  /** An open hand-over of a new asset to a new person, with the receiver's answer and comment. */
  async function handOver(tenant: TenantFixture, assetId: string): Promise<Custody> {
    const personId = (await newPerson(tenant.admin)).id;
    const assignmentId = uuidv7();
    await ownerTenantSql(
      tenant.tenantId,
      `insert into app.assignment (id, tenant_id, asset_id, person_id, acceptance_state, acceptance_answered_at,
         acceptance_via, acceptance_device, acceptance_typed_name, acceptance_comment)
       values ($1, $2, $3, $4, 'declined', now(), 'email', 'web', 'Pat Receiver', 'The charger is missing')`,
      [assignmentId, tenant.tenantId, assetId, personId],
    );
    return { tenant, personId, assetId, assignmentId };
  }

  const insertToken = (c: Custody) =>
    identity.tx(
      (itx) => itx.$executeRaw`
        insert into identity.receipt_token (token_hash, tenant_id, assignment_id, expires_at)
        values (${randomBytes(32)}, ${c.tenant.tenantId}::uuid, ${c.assignmentId}::uuid,
                now() + interval '14 days')`,
    );

  const tokens = async (c: Custody) =>
    (
      await ownerSql(
        'select count(*)::int as n from identity.receipt_token where assignment_id = $1',
        [c.assignmentId],
      )
    ).rows[0]!.n as number;

  const answer = async (c: Custody) =>
    (
      await ownerTenantSql(
        c.tenant.tenantId,
        'select acceptance_typed_name, acceptance_comment, acceptance_state from app.assignment where id = $1',
        [c.assignmentId],
      )
    ).rows[0];

  const update = (c: Custody, set: string, values: unknown[] = []) =>
    sqlState(
      ownerTenantSql(c.tenant.tenantId, `update app.assignment set ${set} where id = $1`, [
        c.assignmentId,
        ...values,
      ]),
    );

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    const assets = async (t: TenantFixture, n: number) => {
      const basics = await seedBasics(t.admin);
      await insertAssets(t.tenantId, basics.category.id, await defaultStatusId(t.admin), n, {
        tagPrefix: 'RCP-',
        modelId: basics.model.id,
      });
      return (await t.admin.get('/v1/assets?limit=10')).body.data.map((a: { id: string }) => a.id);
    };
    const A = await createTenant(app, tenancy, 'rcpta');
    const B = await createTenant(app, tenancy, 'rcptb');
    const [a1, a2] = await assets(A, 2);
    const [b1] = await assets(B, 1);
    erased = await handOver(A, a1);
    kept = await handOver(A, a2);
    purged = await handOver(B, b1);
  });
  afterAll(async () => {
    await app?.close();
    await identity.close();
    await tenancy.onModuleDestroy();
    await retention.onModuleDestroy();
  });

  it('checks how the answer was given and the length of the texts', async () => {
    expect(await update(kept, `acceptance_via = 'sms'`)).toBe('23514');
    expect(await update(kept, `acceptance_device = 'fax'`)).toBe('23514');
    expect(await update(kept, `acceptance_comment = $2`, ['x'.repeat(501)])).toBe('23514');
    expect(await update(kept, `acceptance_typed_name = $2`, ['x'.repeat(201)])).toBe('23514');
    expect(await update(kept, `acceptance_typed_name = ''`)).toBe('23514');
    // a way of answering without the time of the answer
    expect(await update(kept, `acceptance_answered_at = null`)).toBe('23514');
    expect(await update(kept, `acceptance_comment = $2`, ['x'.repeat(500)])).toBeUndefined();
  });

  it('keeps the three receipt events in the asset history', async () => {
    for (const type of ['receipt_confirmed', 'receipt_reported', 'receipt_sorted']) {
      expect(
        await sqlState(
          ownerTenantSql(
            kept.tenant.tenantId,
            `insert into app.asset_history (id, tenant_id, asset_id, event_type) values ($1, $2, $3, $4)`,
            [uuidv7(), kept.tenant.tenantId, kept.assetId, type],
          ),
        ),
        type,
      ).toBeUndefined();
    }
  });

  it('lets the security log take an invalid link', async () => {
    await expect(
      identity.tx((itx) => insertSecurityEvent(itx, { eventType: 'receipt_link_invalid' })),
    ).resolves.toBeUndefined();
  });

  it('gives the link table to the sign-in role, not to the runtime role', async () => {
    await withClient(env.databaseUrl!, async (c) => {
      expect(await sqlState(c.query('select * from identity.receipt_token'))).toBe('42501');
    });
    for (const c of [erased, kept, purged]) await insertToken(c);
    const rows = await identity.tx(
      (itx) => itx.$queryRaw<Array<{ answer: string | null }>>`
        select answer from identity.receipt_token where assignment_id = ${kept.assignmentId}::uuid`,
    );
    expect(rows).toEqual([{ answer: null }]);
  });

  it("erasing a person clears the receiver's texts of their hand-overs and deletes their links", async () => {
    const result = await erasePerson(
      { retention, storage },
      { slug: erased.tenant.slug, who: erased.personId, confirm: erased.personId, actor },
    );
    expect(result.cleared['app.assignment']).toBe(1);
    expect(result.deleted['identity.receipt_token']).toBe(1);
    expect(await answer(erased)).toEqual({
      acceptance_typed_name: null,
      acceptance_comment: null,
      acceptance_state: 'declined',
    });
    expect(await tokens(erased)).toBe(0);
    expect((await answer(kept))!.acceptance_typed_name).toBe('Pat Receiver');
    expect(await tokens(kept)).toBe(1);
  });

  it("purging an organisation removes its links and leaves the other organisation's", async () => {
    await ownerSql(
      `update identity.tenant_directory set status = 'suspended' where tenant_id = $1`,
      [purged.tenant.tenantId],
    );
    const result = await purgeTenant(
      { retention, storage },
      { slug: purged.tenant.slug, confirm: purged.tenant.slug, actor },
    );
    expect(result.rows['identity.receipt_token']).toBe(1);
    expect(await tokens(purged)).toBe(0);
    expect(await tokens(kept)).toBe(1);
  });

  it('passes the schema lint and the role audit', async () => {
    await withOwnerClient(env.migratorUrl!, async (c) => {
      expect(await schemaLintViolations(c)).toEqual([]);
      expect(await auditRoles(c)).toEqual([]);
    });
  });
});
