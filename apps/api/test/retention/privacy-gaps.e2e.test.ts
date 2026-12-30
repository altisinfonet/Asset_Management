import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOwnerClient } from '../../src/db/maintenance.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  ERASED_NAME,
  eraseRequestedPeople,
  purgeExpiredRecords,
  type RecordRetention,
} from '../../src/retention/index.js';
import {
  Client,
  createTenant,
  createUser,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  type TenantFixture,
  testPorts,
  uniq,
} from '../auth/support.js';
import { mobileSignIn, newDeviceId } from '../auth/mobile-support.js';
import { newPerson } from '../lifecycle/support.js';
import * as registry from '../registry/support.js';
import { dbEnabled, env, mode, withClient } from '../support/db.js';

/**
 * 0.8.5 (ED-93, AUDIT B.121): the privacy gaps of the lawyer brief, against the real database (direct and through
 * PgBouncer):
 *  - F-1/F-2 retention periods: ended sessions, the security log, our operator audit (its purge, erasure and billing
 *    records kept), notifications, Contact support messages and unfinished sign-ups are deleted after their period by
 *    the retention role, batch by batch, each batch audited; a second run changes none of the test's own rows;
 *  - F-8 an Administrator erases a person without a login from the web app (`POST /v1/people/{id}/erase`): refused
 *    for an API key, a person with a login and a non-administrator; the scheduler's run erases them like
 *    `cli person:erase`;
 *  - F-3 the erasure leaves no copy of the person's address in any text or JSON column of the database, outside the
 *    documented exceptions (the audit log's old values and the billing records);
 *  - F-7 the "New sign-in" email: from a device not seen in 90 days, never at the first sign-in, at most 3 an hour,
 *    on the phone too.
 */
describe.skipIf(!dbEnabled || !env.retentionUrl || !env.adminUrl)(
  `privacy gaps of 0.8.5 (${mode})`,
  () => {
    const tenancy = newTenancy();
    const retention = newTenancy(env.retentionUrl!, 3);
    const storage = new FakeStorageAdapter();
    const actor = { subject: 'e2e' };
    let app: NestFastifyApplication;
    let A: TenantFixture;

    beforeAll(async () => {
      ({ app } = await startApp());
      A = await createTenant(app, tenancy, 'privacy');
    });
    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      await retention.onModuleDestroy();
    });

    describe('retention periods of the records kept forever before 0.8.5', () => {
      const periods: RecordRetention = {
        sessionDays: 90,
        securityEventMonths: 12,
        operatorAuditMonths: 24,
        notificationMonths: 12,
        supportRequestMonths: 24,
        signupDays: 30,
        batchSize: 2,
      };
      const old = '2001-01-01T00:00:00Z';
      const purge = () =>
        withOwnerClient(env.retentionUrl!, (c) => purgeExpiredRecords(c, periods, actor));

      // two runs over every organisation of the shared e2e database (a few thousand after a full suite)
      it(
        'deletes what is past its period, batch by batch with an audit row each, keeps the rest; a second run changes none of its rows',
        { timeout: 300_000 },
        async () => {
          const tag = uniq();
          // a person signed in on another browser 2001: the session ended long ago; the administrator's is current
          const x = await createUser(app, A, 'viewer', 'retired');
          await ownerSql(
            `update identity.session set created_at = $2, last_seen_at = $2,
                  idle_expires_at = $2::timestamptz + interval '1 hour', expires_at = $2::timestamptz + interval '1 day'
            where user_id = $1`,
            [x.id, old],
          );
          // the security log: three old rows (two batches) and a new one
          const subject = `sec-${tag}@privacy.example`;
          for (const at of [old, old, old, new Date().toISOString()]) {
            await ownerSql(
              `insert into identity.security_event (id, at, event_type, subject, detail)
             values ($1, $2, 'login_failed', $3, '{}'::jsonb)`,
              [uuidv7(), at, subject],
            );
          }
          // our operator audit: an old sign-in goes; the purge, the erasure and the billing records stay (the billing
          // records 5 years old: past this period, within their own 8 financial years, AUDIT B.163)
          const auditIds: Record<string, string> = {};
          const fiveYears = new Date(Date.now() - 5 * 365 * 86_400_000).toISOString();
          for (const action of [
            'operator.login',
            'operator.organisation.purged',
            'operator.person.erased',
            'operator.billing.payment_refunded',
          ]) {
            auditIds[action] = uuidv7();
            await ownerSql(
              `insert into identity.operator_audit (id, at, action, outcome, subject, detail)
             values ($1, $2, $3, 'succeeded', $4, '{}'::jsonb)`,
              [
                auditIds[action],
                action.startsWith('operator.billing.') ? fiveYears : old,
                action,
                `e2e-${tag}`,
              ],
            );
          }
          // notifications: an old one with its delivery, and a new one
          const adminId = (
            await ownerTenantSql(A.tenantId, 'select id from app.user_account where email = $1', [
              A.adminEmail,
            ])
          ).rows[0].id as string;
          const oldNote = uuidv7();
          const newNote = uuidv7();
          for (const [id, at] of [
            [oldNote, old],
            [newNote, new Date().toISOString()],
          ] as const) {
            await ownerTenantSql(
              A.tenantId,
              `insert into app.notification (id, tenant_id, created_at, updated_at, user_id, type, title, dedupe_key)
             values ($1, $2, $3, $3, $4, 'loan.due_soon', 'Due soon', $5)`,
              [id, A.tenantId, at, adminId, `e2e-${id}`],
            );
            await ownerTenantSql(
              A.tenantId,
              `insert into app.notification_delivery (id, tenant_id, created_at, updated_at, notification_id, user_id, type, channel, status)
             values ($1, $2, $3, $3, $4, $5, 'loan.due_soon', 'in_app', 'delivered')`,
              [uuidv7(), A.tenantId, at, id, adminId],
            );
          }
          // a Contact support message last changed in 2001, with the console's copy
          const reference = `SR-${randomBytes(4)
            .toString('hex')
            .toUpperCase()
            .replace(/[ILOU]/g, '0')
            .padEnd(8, '0')
            .slice(0, 8)}`;
          await ownerTenantSql(
            A.tenantId,
            `insert into app.support_request (id, tenant_id, created_at, updated_at, user_id, reference, category, message)
           values ($1, $2, $3, $3, $4, $5, 'question', 'An old question about labels')`,
            [uuidv7(), A.tenantId, old, adminId, reference],
          );
          await ownerSql(
            `insert into identity.support_request_lookup
             (id, tenant_id, reference, organisation_name, user_id, user_name, user_email, category, message, created_at)
           values ($1, $2, $3, 'Org', $4, 'Admin', $5, 'question', 'An old question about labels', $6)`,
            [uuidv7(), A.tenantId, reference, adminId, A.adminEmail, old],
          );
          // sign-ups: one finished in 2001, one left waiting in 2001, one expired two days ago (its secrets go now,
          // the row after its period), one waiting for its link (untouched)
          const signup = (label: string) => `${label}-${tag}@privacy.example`;
          await ownerSql(
            `insert into identity.signup_request (id, email, display_name, status, source, created_at, expires_at, completed_at)
           values (gen_random_uuid(), $1, 'Done', 'completed', 'public', $2, $2, $2)`,
            [signup('done'), old],
          );
          for (const [label, expires] of [
            ['left', old],
            ['lapsed', new Date(Date.now() - 2 * 86_400_000).toISOString()],
            ['waiting', new Date(Date.now() + 86_400_000).toISOString()],
          ] as const) {
            await ownerSql(
              `insert into identity.signup_request
               (id, email, display_name, status, source, password_hash, token_hash, expires_at)
             values (gen_random_uuid(), $1, 'Someone', 'pending', 'public', 'x', $2, $3)`,
              [signup(label), randomBytes(32), expires],
            );
          }

          // ED-109: two e-mailed confirmation links of one hand-over, expired 31 and 29 days ago
          const R = await registry.createTenant(app, tenancy, 'privacy-links');
          const basics = await registry.seedBasics(R.admin);
          await registry.insertAssets(
            R.tenantId,
            basics.category.id,
            await registry.defaultStatusId(R.admin),
            1,
            { tagPrefix: 'RCT-', modelId: basics.model.id },
          );
          const assetId = (await R.admin.get('/v1/assets?limit=1')).body.data[0].id as string;
          const assignmentId = uuidv7();
          await ownerTenantSql(
            R.tenantId,
            `insert into app.assignment (id, tenant_id, asset_id, person_id) values ($1, $2, $3, $4)`,
            [assignmentId, R.tenantId, assetId, (await newPerson(R.admin)).id],
          );
          const [oldLink, recentLink] = [randomBytes(32), randomBytes(32)];
          for (const [hash, days] of [
            [oldLink, 31],
            [recentLink, 29],
          ] as const) {
            await ownerSql(
              `insert into identity.receipt_token (token_hash, tenant_id, assignment_id, expires_at)
               values ($1, $2, $3, now() - make_interval(days => $4))`,
              [hash, R.tenantId, assignmentId, days],
            );
          }

          const first = await purge();
          // no count: a receipt test running alongside may delete the old row first (the next stored link does too)
          const links = await ownerSql(
            'select token_hash from identity.receipt_token where assignment_id = $1',
            [assignmentId],
          );
          expect(links.rows.map((r) => r.token_hash)).toEqual([recentLink]);
          expect(first.deleted['identity.session']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['identity.security_event']).toBeGreaterThanOrEqual(3);
          expect(first.deleted['identity.operator_audit']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['app.notification']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['app.notification_delivery']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['app.support_request']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['identity.support_request_lookup']).toBeGreaterThanOrEqual(1);
          expect(first.deleted['identity.signup_request']).toBeGreaterThanOrEqual(2);
          expect(first.signupsExpired).toBeGreaterThanOrEqual(1);

          // what was past its period is gone, the rest stays
          expect(
            (
              await ownerSql('select count(*)::int as n from identity.session where user_id = $1', [
                x.id,
              ])
            ).rows[0].n,
          ).toBe(0);
          expect(
            (
              await ownerSql(
                'select count(*)::int as n from identity.security_event where subject = $1',
                [subject],
              )
            ).rows[0].n,
          ).toBe(1);
          const kept = await ownerSql(
            'select action from identity.operator_audit where subject = $1 order by action',
            [`e2e-${tag}`],
          );
          expect(kept.rows.map((r) => r.action)).toEqual([
            'operator.billing.payment_refunded',
            'operator.organisation.purged',
            'operator.person.erased',
          ]);
          const notes = await ownerTenantSql(
            A.tenantId,
            'select id from app.notification where id = any($1::uuid[])',
            [[oldNote, newNote]],
          );
          expect(notes.rows.map((r) => r.id)).toEqual([newNote]);
          expect(
            (
              await ownerSql(
                'select count(*)::int as n from identity.support_request_lookup where reference = $1',
                [reference],
              )
            ).rows[0].n,
          ).toBe(0);
          const signups = await ownerSql(
            `select email, status, password_hash, token_hash from identity.signup_request
            where email like $1 order by email`,
            [`%-${tag}@privacy.example`],
          );
          expect(signups.rows).toEqual([
            { email: signup('lapsed'), status: 'expired', password_hash: null, token_hash: null },
            {
              email: signup('waiting'),
              status: 'pending',
              password_hash: 'x',
              token_hash: expect.any(Buffer),
            },
          ]);

          // every batch is on record (ids, counts and the cutoff only); three security events took two batches
          const audit = await ownerSql(
            `select detail from identity.operator_audit
            where action = 'operator.retention.records_purged' and subject = 'e2e'
              and detail->>'table' = 'identity.security_event'`,
          );
          expect(audit.rows.length).toBeGreaterThanOrEqual(2);
          for (const r of audit.rows) {
            expect(r.detail.deleted).toBeLessThanOrEqual(periods.batchSize);
            expect(Object.keys(r.detail).sort()).toEqual(['before', 'deleted', 'table']);
          }

          // idempotent, on this test's OWN rows: the e2e database is shared with files running at the same time
          // (test/operator/support-requests plants backdated support messages), so the second run's global counts
          // are not ours to assert. Every row this test made or kept must come out of the second run unchanged,
          // and none of them may be past its period.
          const ownRows = async (): Promise<Record<string, Array<Record<string, unknown>>>> => ({
            session: (
              await ownerSql(
                `select id, user_id, created_at, idle_expires_at, expires_at, revoked_at
                   from identity.session where tenant_id = $1 or user_id = $2 order by id`,
                [A.tenantId, x.id],
              )
            ).rows,
            security_event: (
              await ownerSql(
                'select id, at, event_type from identity.security_event where subject = $1 order by id',
                [subject],
              )
            ).rows,
            operator_audit: (
              await ownerSql(
                'select id, at, action from identity.operator_audit where subject = $1 order by id',
                [`e2e-${tag}`],
              )
            ).rows,
            notification: (
              await ownerTenantSql(
                A.tenantId,
                'select id, created_at from app.notification where tenant_id = $1 order by id',
                [A.tenantId],
              )
            ).rows,
            notification_delivery: (
              await ownerTenantSql(
                A.tenantId,
                `select id, notification_id, created_at, status from app.notification_delivery
                  where tenant_id = $1 order by id`,
                [A.tenantId],
              )
            ).rows,
            support_request: (
              await ownerTenantSql(
                A.tenantId,
                'select id, reference, updated_at from app.support_request where tenant_id = $1 order by id',
                [A.tenantId],
              )
            ).rows,
            support_request_lookup: (
              await ownerSql(
                'select id, reference, created_at from identity.support_request_lookup where tenant_id = $1 order by id',
                [A.tenantId],
              )
            ).rows,
            signup_request: (
              await ownerSql(
                `select id, email, status, password_hash, token_hash, expires_at, completed_at
                   from identity.signup_request where email like $1 order by id`,
                [`%-${tag}@privacy.example`],
              )
            ).rows,
          });
          const before = await ownRows();
          expect(before.security_event).toHaveLength(1);
          expect(before.operator_audit).toHaveLength(3);
          expect(before.signup_request).toHaveLength(2);

          const second = await purge();
          const after = await ownRows();
          // none of the test's rows changed or disappeared
          for (const [table, rows] of Object.entries(before)) {
            const now = new Map(after[table]!.map((r) => [r.id, r]));
            expect(
              rows.map((r) => now.get(r.id)),
              table,
            ).toEqual(rows);
          }
          // and nothing of its own data is past its period (the second run's cutoffs)
          const cut = Object.fromEntries(
            Object.entries(second.cutoffs).map(([k, v]) => [k, new Date(v).getTime()]),
          );
          const t = (v: unknown) => (v === null ? Infinity : new Date(v as string).getTime());
          expect(
            after.session!.filter(
              (r) =>
                Math.min(t(r.expires_at), t(r.idle_expires_at), t(r.revoked_at)) < cut.session!,
            ),
          ).toEqual([]);
          expect(after.security_event!.filter((r) => t(r.at) < cut.security_event!)).toEqual([]);
          expect(
            after.operator_audit!.filter(
              (r) => t(r.at) < cut.operator_audit! && r.action === 'operator.login',
            ),
          ).toEqual([]);
          expect(after.notification!.filter((r) => t(r.created_at) < cut.notification!)).toEqual(
            [],
          );
          expect(
            after.notification_delivery!.filter((r) => t(r.created_at) < cut.notification!),
          ).toEqual([]);
          expect(
            after.support_request!.filter((r) => t(r.updated_at) < cut.support_request!),
          ).toEqual([]);
          expect(after.support_request_lookup!.filter((r) => r.reference === reference)).toEqual(
            [],
          );
          expect(
            after.signup_request!.filter((r) =>
              r.status === 'completed' || r.status === 'expired'
                ? t(r.completed_at ?? r.expires_at) < cut.signup_request!
                : t(r.expires_at) < Date.now() - 86_400_000,
            ),
          ).toEqual([]);
        },
      );

      it('app_user cannot delete the records itself', async () => {
        await withClient(env.databaseUrl!, async (c) => {
          await expect(c.query('delete from identity.security_event')).rejects.toThrow(
            /permission denied/,
          );
          await expect(c.query('delete from identity.operator_audit')).rejects.toThrow(
            /permission denied/,
          );
        });
      });
    });

    describe('an Administrator erases a person without a login (F-8) and no copy of the address is left (F-3)', () => {
      it('refuses an API key, a non-administrator and a person with a login; schedules the erasure; the run erases them', async () => {
        const email = `pat-${uniq()}@privacy.example`;
        const created = await A.admin.post('/v1/people', {
          display_name: 'Pat Borrower',
          first_name: 'Pat',
          last_name: 'Borrower',
          email,
          phone: '+44 20 7946 0000',
        });
        expect(created.status, created.raw).toBe(201);
        const personId = created.body.id as string;

        // copies of the address outside the person: the organisation's sign-up email and the console's owner
        // address, a sign-up of the organisation, an abandoned sign-up and a security event naming it
        await ownerSql('update identity.tenant_plan set signup_email = $2 where tenant_id = $1', [
          A.tenantId,
          email,
        ]);
        await ownerSql(
          `insert into identity.tenant_overview (tenant_id, name, owner_email) values ($1, 'Org', $2)
           on conflict (tenant_id) do update set owner_email = excluded.owner_email`,
          [A.tenantId, email],
        );
        await ownerSql(
          `insert into identity.signup_request (id, email, display_name, status, source, expires_at, completed_at, tenant_id)
           values (gen_random_uuid(), $1, 'Pat', 'completed', 'public', now(), now(), $2),
                  (gen_random_uuid(), $1, 'Pat', 'expired', 'public', now(), null, null)`,
          [email, A.tenantId],
        );
        await ownerSql(
          `insert into identity.security_event (id, event_type, subject, detail)
           values ($1, 'password_reset_requested', $2, '{}'::jsonb)`,
          [uuidv7(), email],
        );

        // the scan sees every copy before the erasure
        expect(await copiesOf(email)).toEqual(
          expect.arrayContaining([
            'app.person.email',
            'identity.security_event.subject',
            'identity.signup_request.email',
            'identity.tenant_overview.owner_email',
            'identity.tenant_plan.signup_email',
          ]),
        );

        // an API key: refused (an Administrator signed in to the app only)
        const key = await A.admin.post('/v1/api-keys', {
          name: `erase-${uniq()}`,
          scopes: ['asset:read'],
        });
        expect(key.status, key.raw).toBe(201);
        const keyed = await new Client(app).post(`/v1/people/${personId}/erase`, undefined, {
          headers: { authorization: `Bearer ${key.body.secret}` },
        });
        expect(keyed.status).toBe(403);
        // a non-administrator: refused
        const viewer = await createUser(app, A, 'viewer', 'eraser');
        expect((await viewer.client.post(`/v1/people/${personId}/erase`)).status).toBe(403);
        // a person with a login: refused (Users > Delete account)
        const ownPerson = (
          await ownerTenantSql(A.tenantId, 'select id from app.person where user_id = $1', [
            viewer.id,
          ])
        ).rows[0].id as string;
        const withLogin = await A.admin.post(`/v1/people/${ownPerson}/erase`);
        expect([withLogin.status, withLogin.body.code]).toEqual([409, 'conflict']);
        // another organisation's person: not found
        expect((await A.admin.post(`/v1/people/${randomUUID()}/erase`)).status).toBe(404);

        // scheduled; asking again answers the same
        const asked = await A.admin.post(`/v1/people/${personId}/erase`);
        expect(asked.status, asked.raw).toBe(202);
        expect(asked.body).toEqual({ status: 'scheduled', requested_at: expect.any(String) });
        const again = await A.admin.post(`/v1/people/${personId}/erase`);
        expect([again.status, again.body.requested_at]).toEqual([202, asked.body.requested_at]);

        // the scheduler's run (the job, or the hourly sweep)
        const run = await eraseRequestedPeople({ retention, storage }, actor, A.tenantId);
        expect(run.refused).toEqual([]);
        expect(run.erased.map((r) => r.personId)).toEqual([personId]);
        const person = await ownerTenantSql(
          A.tenantId,
          'select display_name, first_name, email, phone, status from app.person where id = $1',
          [personId],
        );
        expect(person.rows[0]).toEqual({
          display_name: ERASED_NAME,
          first_name: null,
          email: null,
          phone: null,
          status: 'inactive',
        });
        expect(
          (
            await ownerTenantSql(
              A.tenantId,
              'select count(*)::int as n from app.person_erasure',
              [],
            )
          ).rows[0].n,
        ).toBe(0);
        const done = await ownerTenantSql(
          A.tenantId,
          `select action from app.audit_log where entity_id = $1 and action like 'person.eras%' order by action`,
          [personId],
        );
        // the erasure is in the organisation's audit log (written by the retention role); the request through the
        // app's audit writer (a capturing fake here)
        expect(done.rows.map((r) => r.action)).toEqual(['person.erased']);
        expect(
          testPorts.audit.entries.filter(
            (e) => e.action === 'person.erasure_requested' && e.entityId === personId,
          ),
        ).toHaveLength(1);
        const opAudit = await ownerSql(
          `select detail from identity.operator_audit where action = 'operator.person.erased' and tenant_id = $1
            and detail->>'person_id' = $2`,
          [A.tenantId, personId],
        );
        expect(opAudit.rows[0]?.detail).toMatchObject({ via: 'administrator' });
        // erased already: 409
        expect((await A.admin.post(`/v1/people/${personId}/erase`)).status).toBe(409);

        // F-3: no text or JSON column of the database holds the address any more, outside the documented exceptions
        const found = await copiesOf(email);
        expect(found).toEqual([]);
      });
    });

    describe('the "New sign-in" email (F-7)', () => {
      const newLogins = (to: string) =>
        testPorts.mail.sent.filter((m) => m.to === to && m.template === 'auth.new-login');

      it('not at the first sign-in, then from a new browser only, at most 3 an hour, on the phone too', async () => {
        const u = await createUser(app, A, 'viewer', 'traveller');
        // the first sign-in of the account records its browser quietly
        const home = new Client(app);
        expect((await home.login(u.email, u.password)).status).toBe(200);
        expect(home.deviceCookie).toMatch(/^__Host-at_device=|^at_device=/);
        expect(newLogins(u.email)).toHaveLength(0);
        // the same browser again: known
        expect((await home.login(u.email, u.password)).status).toBe(200);
        expect(newLogins(u.email)).toHaveLength(0);
        // a new browser: mailed, in the person's language, with the device and the "this wasn't me" link, no IP
        const laptop = new Client(app);
        const signedIn = await laptop.post(
          '/v1/auth/login',
          { email: u.email, password: u.password },
          {
            headers: {
              'user-agent':
                'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
            },
          },
        );
        expect(signedIn.status).toBe(200);
        const [mail] = newLogins(u.email);
        expect(mail).toBeDefined();
        expect(mail!.data).toMatchObject({
          browser: 'Firefox',
          os: 'Linux',
          occurredAt: expect.any(String),
          securityUrl: expect.stringMatching(/\/account\/security$/),
        });
        expect(mail!.data).not.toHaveProperty('ip');
        // the phone: a new device too
        await mobileSignIn(app, u.email, u.password, { deviceId: newDeviceId() });
        expect(newLogins(u.email)).toHaveLength(2);
        // a third new browser is mailed, the fourth within the hour is not
        await new Client(app).login(u.email, u.password);
        expect(newLogins(u.email)).toHaveLength(3);
        await new Client(app).login(u.email, u.password);
        expect(newLogins(u.email)).toHaveLength(3);
      });
    });
  },
);

/** Tables whose copies of an address an erasure keeps on purpose (data-inventory.md, lawyer brief F-5 and section 7). */
const KEPT_COPIES = new Set([
  // the audit trail's old and new values (ED-62; the lawyer decides on F-5)
  'app.audit_log',
  // billing: invoices and the payer, kept for the statutory period
  'identity.billing_invoice',
  'identity.billing_profile',
  'identity.billing_subscription',
  'identity.billing_payment',
  'identity.billing_event',
  'identity.payment_event',
  'identity.plan_subscription',
]);

/** Every text, varchar, citext, json and jsonb column (and text array) of `app` and `identity` holding `email`. */
async function copiesOf(email: string): Promise<string[]> {
  return withClient(env.adminUrl!, async (c) => {
    const { rows: cols } = await c.query<{ schema: string; table: string; column: string }>(
      `select n.nspname as schema, cl.relname as table, a.attname as column
         from pg_attribute a
         join pg_class cl on cl.oid = a.attrelid
         join pg_namespace n on n.oid = cl.relnamespace
         join pg_type t on t.oid = a.atttypid
        where n.nspname in ('app', 'identity') and cl.relkind in ('r', 'p') and not cl.relispartition
          and a.attnum > 0 and not a.attisdropped
          and (t.typname in ('text', 'varchar', 'citext', 'json', 'jsonb', '_text', 'bpchar'))
        order by 1, 2, 3`,
    );
    const found: string[] = [];
    for (const col of cols) {
      const table = `${col.schema}.${col.table}`;
      if (KEPT_COPIES.has(table)) continue;
      const { rows } = await c.query<{ n: number }>(
        `select count(*)::int as n from ${col.schema}."${col.table}"
          where position(lower($1) in lower("${col.column}"::text)) > 0`,
        [email],
      );
      if (rows[0]!.n > 0) found.push(`${table}.${col.column}`);
    }
    return found;
  });
}
