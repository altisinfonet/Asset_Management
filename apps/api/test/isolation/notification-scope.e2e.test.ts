import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { NOTIFICATION_SUBSCRIPTIONS } from '../../src/notifications/subscriptions.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { OUTBOX_PUBLISHER, type OutboxPublisher } from '../../src/ports/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  type App,
  type Basics,
  type TenantFixture,
  basics,
  createTenant,
  createUser,
  inDays,
  keyed,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';
import { seedChannel } from '../notifications/channel-support.js';
import { newAccessory, newConsumable } from '../stock/support.js';
import { createScopedUser } from '../scoping/support.js';

/**
 * NOTIFICATION SCOPE REPLAY (security review 2026-12-16, AUDIT B.109; ED-26). Every entry of
 * `NOTIFICATION_SUBSCRIPTIONS` is replayed against a LOCATION ADMINISTRATOR (the built-in Administrator role, `*`,
 * assigned with `scope_type=location` to the site "In"): an organisation-only notification (the webhooks, the plan,
 * support sessions, deleted accounts, licences, a model's organisation-wide stock) and a notification about a record
 * at the other site "Out" must never reach them, in the bell or by e-mail; an org-wide Administrator, the witness,
 * receives each one (so the fixture really produced the notification). An entry that addresses one user personally
 * (the requester of their own export, the uploader of their own file, a borrower) says so and is checked to be
 * marked `personal`. The suite FAILS when a subscription has no case here, so a new notification cannot ship
 * without a decision about location administrators.
 */
describe.skipIf(!dbEnabled)(`notification scope replay: a location administrator (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let b: Basics;
  let outbox: OutboxPublisher;
  let runtime: TenancyService;
  let siteIn: string;
  let siteOut: string;
  let locAdmin: { id: string; email: string };
  let orgAdmin: { id: string; email: string };
  /** a credential-like part of a webhook URL, made at run time */
  const urlToken = randomBytes(12).toString('hex');

  type Case =
    | { kind: 'org-only' | 'outside-scope'; publish: () => Promise<void> }
    | { kind: 'personal'; reason: string };

  const publish = (
    type: string,
    aggregateType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
  ) =>
    runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      outbox.publish(tx, { type, aggregateType, aggregateId, payload }),
    );

  async function relay() {
    const r = new OutboxRelay({
      tenancy: runtime,
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    });
    await r.runOnce();
    await r.runOnce();
  }

  const typesFor = async (userId: string): Promise<string[]> =>
    (
      await ownerTenantSql(t.tenantId, 'select type from app.notification where user_id = $1', [
        userId,
      ])
    ).rows.map((r) => (r as { type: string }).type);

  async function webhookPaused(): Promise<void> {
    const hook = await ownerTenantSql(
      t.tenantId,
      `insert into app.webhook_endpoint (id, tenant_id, url, events, secret, key_id, status, consecutive_failures,
                                         paused_reason, paused_at)
       values (gen_random_uuid(), $1, $2, array['asset.created'], '\\x00'::bytea, 'k1', 'paused', 50, 'failures', now())
       returning id`,
      [t.tenantId, `https://hooks.example.com/services/${urlToken}?token=${urlToken}`],
    );
    const endpointId = (hook.rows[0] as { id: string }).id;
    await publish('webhook_endpoint.paused', 'webhook_endpoint', endpointId, {
      endpointId,
      failures: 50,
    });
  }

  async function channelPaused(): Promise<void> {
    const id = await seedChannel(t, {
      app: 'slack',
      url: `https://hooks.slack.com/services/T0/B0/${urlToken}`,
      name: 'IT team',
    });
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel
          set status = 'paused', paused_reason = 'failures', paused_at = now(), consecutive_failures = 10
        where id = $1`,
      [id],
    );
    await publish('notification_channel.paused', 'notification_channel', id, {
      channelId: id,
      failures: 10,
    });
  }

  async function accountDeleted(): Promise<void> {
    const v = await createUser(app, t, 'viewer', 'leaver');
    const del = await v.client.post('/v1/auth/me/deletion', { password: v.password });
    expect(del.status, del.raw).toBe(202);
  }

  /** A person cancelled their own account deletion (review 2026-12-16 M2): told to the Administrators. */
  async function accountDeletionCancelled(): Promise<void> {
    const v = await createUser(app, t, 'viewer', 'stayer');
    await publish('user.account_deletion_cancelled', 'user', v.id, { status: 'active' });
  }

  async function supportSessionStarted(): Promise<void> {
    const grant = await ownerTenantSql(
      t.tenantId,
      `insert into app.support_grant (id, tenant_id, level, duration, granted_by, expires_at)
       values (gen_random_uuid(), $1, 'read_only', '1h', $2, now() + interval '1 hour') returning id`,
      [t.tenantId, orgAdmin.id],
    );
    const session = await ownerTenantSql(
      t.tenantId,
      `insert into app.support_session (id, tenant_id, grant_id, operator_name, level, reason, expires_at)
       values (gen_random_uuid(), $1, $2, 'Support', 'read_only', 'a ticket', now() + interval '30 minutes') returning id`,
      [t.tenantId, (grant.rows[0] as { id: string }).id],
    );
    const id = (session.rows[0] as { id: string }).id;
    await publish('support.session_started', 'support_session', id, {});
  }

  const plan = (type: string, payload: Record<string, unknown>) => () =>
    publish(type, 'tenant', t.tenantId, payload);

  async function consumableLow(locationId: string): Promise<string> {
    const item = await newConsumable(t.admin, { location_id: locationId, min_qty: 5 });
    await publish('consumable.low_stock', 'consumable', item.id, { consumableId: item.id });
    return item.id;
  }

  async function accessoryLow(): Promise<void> {
    const item = await newAccessory(t.admin, { location_id: siteOut, min_qty: 50 });
    await publish('accessory.low_stock', 'accessory', item.id, { accessoryId: item.id });
  }

  async function modelLow(): Promise<void> {
    const model = await t.admin.post('/v1/models', {
      category_id: b.categoryId,
      name: unique('Model'),
      min_in_stock: 5,
    });
    expect(model.status, model.raw).toBe(201);
    await publish('asset_model.low_stock', 'asset_model', model.body.id, {
      modelId: model.body.id,
    });
  }

  async function licenceExpiring(): Promise<void> {
    const lic = await t.admin.post('/v1/licenses', {
      name: unique('Licence'),
      seats: 2,
      expiration_date: inDays(10),
    });
    expect(lic.status, lic.raw).toBe(201);
    await publish('license.expiring', 'license', lic.body.id, {
      licenseId: lic.body.id,
      expiresOn: inDays(10),
      leadDays: 30,
      daysLeft: 10,
      alertDate: inDays(0),
    });
  }

  async function warrantyExpiring(): Promise<void> {
    const asset = await newAsset(t.admin, b.categoryId, {
      location_id: siteOut,
      warranty_end: inDays(10),
    });
    await publish('asset.warranty_expiring', 'asset', asset.id, {
      assetId: asset.id,
      expiresOn: inDays(10),
      leadDays: 30,
      daysLeft: 10,
      alertDate: inDays(0),
    });
  }

  async function loanOverdue(): Promise<void> {
    const asset = await newAsset(t.admin, b.categoryId, { location_id: siteOut });
    const person = await newPerson(t.admin);
    const out = await t.admin.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person.id, expected_return: inDays(3) },
      keyed(),
    );
    expect(out.status, out.raw).toBe(201);
    const loan = await ownerTenantSql(
      t.tenantId,
      'select id from app.assignment where asset_id = $1 and checked_in_at is null',
      [asset.id],
    );
    const assignmentId = (loan.rows[0] as { id: string }).id;
    await publish('loan.overdue', 'assignment', assignmentId, {
      assignmentId,
      assetId: asset.id,
      personId: person.id,
      poolId: null,
      daysOverdue: 3,
      alertDate: inDays(0),
    });
  }

  /** V1.1-6 (ED-109): a hand-over at the other site, reported as not right on the screen. */
  async function receiptReported(): Promise<void> {
    const asset = await newAsset(t.admin, b.categoryId, { location_id: siteOut });
    const person = await newPerson(t.admin);
    const out = await t.admin.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person.id, acceptance_required: true },
      keyed(),
    );
    expect(out.status, out.raw).toBe(201);
    const reported = await t.admin.post(
      `/v1/assignments/${out.body.assignment.id}/receipt/confirm-here`,
      { answer: 'not_right', typed_name: 'Asha Roy', device: 'web' },
      keyed(),
    );
    expect(reported.status, reported.raw).toBe(200);
  }

  const personal = (reason: string): Case => ({ kind: 'personal', reason });

  /** One case per subscription (by outbox event type). */
  const CASES: Record<string, Case> = {
    'webhook_endpoint.paused': { kind: 'org-only', publish: webhookPaused },
    'notification_channel.paused': { kind: 'org-only', publish: channelPaused },
    'plan.payment_failed': {
      kind: 'org-only',
      publish: plan('plan.payment_failed', { plan: 'pro', graceEndsOn: inDays(7) }),
    },
    'plan.audit_retention_reduced': {
      kind: 'org-only',
      publish: plan('plan.audit_retention_reduced', {
        plan: 'free',
        months: 1,
        purgeFrom: inDays(30),
      }),
    },
    'plan.storage_over_limit': {
      kind: 'org-only',
      publish: plan('plan.storage_over_limit', {
        plan: 'free',
        usedBytes: 2_000_000_000,
        limitBytes: 1_000_000_000,
        since: inDays(0),
      }),
    },
    // M6-TOPS-05 (ED-94): the storage clean-up's warnings 30 and 7 days before (organisation-only)
    'plan.storage_cleanup_warning': {
      kind: 'org-only',
      publish: plan('plan.storage_cleanup_warning', {
        plan: 'free',
        warning: 30,
        removalOn: inDays(30),
        since: inDays(-335),
        files: 3,
        bytes: 3_000_000,
        limitBytes: 1_000_000_000,
      }),
    },
    'user.account_deleted': { kind: 'org-only', publish: accountDeleted },
    'user.account_deletion_cancelled': { kind: 'org-only', publish: accountDeletionCancelled },
    'support.session_started': { kind: 'org-only', publish: supportSessionStarted },
    'asset_model.low_stock': { kind: 'org-only', publish: modelLow },
    'license.expiring': { kind: 'org-only', publish: licenceExpiring },
    'consumable.low_stock': {
      kind: 'outside-scope',
      publish: async () => void (await consumableLow(siteOut)),
    },
    'accessory.low_stock': { kind: 'outside-scope', publish: accessoryLow },
    'asset.warranty_expiring': { kind: 'outside-scope', publish: warrantyExpiring },
    'loan.overdue': { kind: 'outside-scope', publish: loanOverdue },
    'assignment.receipt_reported': { kind: 'outside-scope', publish: receiptReported },
    'attachment.infected': personal('the uploader of the file'),
    'asset.checked_out': personal('the person the asset was checked out to'),
    'loan.due_soon': personal('the borrower'),
    'export.completed': personal('the requester of the export'),
    'data_export.ready': personal('the requester of the data export'),
    'data_export.failed': personal('the requester of the data export'),
    'label.batch.ready': personal('the requester of the label batch'),
    'label.batch.failed': personal('the requester of the label batch'),
    'import.completed': personal('the requester of the import'),
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'notifscope');
    b = await basics(t);
    outbox = app.get<OutboxPublisher>(OUTBOX_PUBLISHER, { strict: false });
    runtime = app.get(TenancyService, { strict: false });
    siteIn = (await newLocation(t.admin)).id;
    siteOut = (await newLocation(t.admin)).id;
    locAdmin = await createScopedUser(app, t, 'tenant_admin', [siteIn], 'locadmin');
    orgAdmin = await createUser(app, t, 'tenant_admin', 'orgadmin');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
  });

  it('has a case for every subscription', () => {
    const missing = NOTIFICATION_SUBSCRIPTIONS.map((s) => s.event).filter((e) => !CASES[e]);
    expect(missing, 'subscriptions without a notification scope case').toEqual([]);
    const stale = Object.keys(CASES).filter(
      (e) => !NOTIFICATION_SUBSCRIPTIONS.some((s) => s.event === e),
    );
    expect(stale, 'cases without a subscription').toEqual([]);
  });

  it('an entry said to address users personally is marked personal (its recipients are named, not holders)', () => {
    for (const sub of NOTIFICATION_SUBSCRIPTIONS) {
      if (CASES[sub.event]?.kind === 'personal') {
        expect(sub.recipients.personal, sub.event).toBe(true);
      }
    }
  });

  it('a location administrator never receives an organisation-only notification or one about another site', async () => {
    const replayed = NOTIFICATION_SUBSCRIPTIONS.filter((s) => CASES[s.event]?.kind !== 'personal');
    for (const sub of replayed) {
      const c = CASES[sub.event]!;
      if (c.kind !== 'personal') await c.publish();
    }
    // the control: a consumable at the administrator's own site does reach them
    const control = await consumableLow(siteIn);
    const mailsBefore = testPorts.mail.sent.length;
    await relay();

    const witness = await typesFor(orgAdmin.id);
    const scoped = await typesFor(locAdmin.id);
    for (const sub of replayed) {
      expect(witness, `the org-wide Administrator is told: ${sub.type}`).toContain(sub.type);
    }
    const leaked = replayed.map((s) => s.type).filter((type) => scoped.includes(type));
    // only the control (the consumable at "In") reaches the location administrator
    expect(
      leaked.filter((type) => type !== 'consumable.low_stock'),
      'leaked',
    ).toEqual([]);
    const stock = await ownerTenantSql(
      t.tenantId,
      `select distinct entity_id from app.notification where user_id = $1 and type = 'consumable.low_stock'`,
      [locAdmin.id],
    );
    expect(stock.rows.map((r) => (r as { entity_id: string }).entity_id)).toEqual([control]);
    for (const m of testPorts.mail.sent.slice(mailsBefore)) {
      expect(JSON.stringify(m.data), 'a webhook URL is never mailed whole').not.toContain(urlToken);
    }
  });

  it('a webhook paused notification names the host, never the path or the query of the URL', async () => {
    const rows = await ownerTenantSql(
      t.tenantId,
      `select title, body from app.notification where user_id = $1 and type = 'webhook_endpoint.paused'`,
      [orgAdmin.id],
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows as Array<{ title: string; body: string }>) {
      expect(row.title).toContain('hooks.example.com');
      expect(`${row.title} ${row.body}`).not.toContain(urlToken);
    }
  });

  it('an administrator who re-addresses a type to the Administrator role still reaches only org-wide holders', async () => {
    await ownerTenantSql(
      t.tenantId,
      `insert into app.notification_rule (id, tenant_id, type, enabled, recipient_roles)
       values (gen_random_uuid(), $1, 'license.expiring', true, array['tenant_admin'])
       on conflict (tenant_id, type) do update set recipient_roles = excluded.recipient_roles`,
      [t.tenantId],
    );
    const before = (await typesFor(locAdmin.id)).length;
    await licenceExpiring();
    await relay();
    expect(await typesFor(orgAdmin.id)).toContain('license.expiring');
    expect((await typesFor(locAdmin.id)).length).toBe(before);
  });
});
