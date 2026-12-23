import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { ownerTenantSql } from '../auth/support.js';
import {
  type FixtureTenant,
  createFixtureTenant,
  dbEnabled,
  env,
  mode,
  newTenancy,
  rawTenantTx,
  schemaLintViolations,
  sqlState,
  withClient,
} from '../support/db.js';

/**
 * ED-108, migration 1060: the tables of the Slack and Microsoft Teams alerts at the database, as the runtime role
 * sees them (direct or through PgBouncer): tenant isolation, the checks, the cascade from a channel to what is
 * waiting for it and what was posted, and the schema lint.
 */
describe.skipIf(!dbEnabled)(`notification channel tables (${mode})`, () => {
  const tenancy = newTenancy();
  const TABLES = [
    'notification_channel',
    'notification_channel_item',
    'notification_channel_post',
  ] as const;
  let A: FixtureTenant;
  let B: FixtureTenant;

  /** A channel with one waiting item and one post, written as the owner. */
  async function seed(tenantId: string): Promise<string> {
    const id = uuidv7();
    await ownerTenantSql(
      tenantId,
      `insert into app.notification_channel (id, tenant_id, name, app, link_secret, link_key_id, link_hint, types)
       values ($1, $2, 'IT team', 'slack', '\\x00', 'test', '…test', '{loan.overdue}')`,
      [id, tenantId],
    );
    await ownerTenantSql(
      tenantId,
      `insert into app.notification_channel_item (id, tenant_id, channel_id, type, vars, dedupe_key)
       values ($1, $2, $3, 'license.expiring', '{"name":"Office"}', 'item-1')`,
      [uuidv7(), tenantId, id],
    );
    await ownerTenantSql(
      tenantId,
      `insert into app.notification_channel_post (id, tenant_id, channel_id, kind, type, dedupe_key, body)
       values ($1, $2, $3, 'alert', 'loan.overdue', 'post-1', '{}')`,
      [uuidv7(), tenantId, id],
    );
    return id;
  }

  const countFor = (tenantId: string, table: string, channelId: string) =>
    ownerTenantSql(
      tenantId,
      `select count(*)::int as n from app.${table} where ${
        table === 'notification_channel' ? 'id' : 'channel_id'
      } = $1`,
      [channelId],
    ).then((r) => r.rows[0].n as number);

  /** One statement as app_user under a tenant's context. */
  const asUser = (tenantId: string, sql: string, params: unknown[] = []) =>
    withClient(env.databaseUrl!, (c) => rawTenantTx(c, tenantId, () => c.query(sql, params)));

  beforeAll(async () => {
    A = await createFixtureTenant(tenancy, 'chana');
    B = await createFixtureTenant(tenancy, 'chanb');
  });
  afterAll(async () => {
    await tenancy.onModuleDestroy();
  });

  it("tenant B's channel, items and posts are invisible to tenant A", async () => {
    await seed(B.id);
    for (const table of TABLES) {
      const seenByA = await asUser(A.id, `select count(*)::int as n from app.${table}`);
      expect(seenByA.rows[0].n, table).toBe(0);
      const seenByB = await asUser(B.id, `select count(*)::int as n from app.${table}`);
      expect(seenByB.rows[0].n, table).toBeGreaterThan(0);
    }
  });

  it('only Slack and Teams, a paused channel has a reason, and a dedupe key is used once', async () => {
    const channel = await seed(A.id);
    const insert = (app: string) =>
      asUser(
        A.id,
        `insert into app.notification_channel (id, tenant_id, name, app, link_secret, link_key_id, link_hint, types)
         values ($1, $2, 'x', $3, '\\x00', 'test', '…test', '{loan.overdue}')`,
        [uuidv7(), A.id, app],
      );
    expect(await sqlState(insert('discord'))).toBe('23514');
    expect(await sqlState(insert('teams'))).toBeUndefined();
    expect(
      await sqlState(
        asUser(A.id, `update app.notification_channel set status = 'paused' where id = $1`, [
          channel,
        ]),
      ),
    ).toBe('23514');
    for (const [table, columns, values] of [
      ['notification_channel_item', 'type, vars', `'license.expiring', '{}'`],
      ['notification_channel_post', 'kind, body', `'alert', '{}'`],
    ] as const) {
      const key = table === 'notification_channel_item' ? 'item-1' : 'post-1';
      expect(
        await sqlState(
          asUser(
            A.id,
            `insert into app.${table} (id, tenant_id, channel_id, dedupe_key, ${columns})
             values ($1, $2, $3, $4, ${values})`,
            [uuidv7(), A.id, channel, key],
          ),
        ),
        table,
      ).toBe('23505');
    }
  });

  it('deleting a channel deletes its waiting items and its posts', async () => {
    const channel = await seed(A.id);
    for (const table of TABLES) expect(await countFor(A.id, table, channel), table).toBe(1);
    const deleted = await asUser(A.id, 'delete from app.notification_channel where id = $1', [
      channel,
    ]);
    expect(deleted.rowCount).toBe(1);
    for (const table of TABLES) expect(await countFor(A.id, table, channel), table).toBe(0);
  });

  it('app.schema_lint() reports nothing', async () => {
    expect(await withClient(env.migratorUrl!, schemaLintViolations)).toEqual([]);
  });
});
