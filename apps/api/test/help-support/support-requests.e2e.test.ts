import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderTemplate } from '../../src/mail/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import { Client, createUser, dbEnabled, ownerSql, testPorts } from '../auth/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  type App,
  auditRows,
  createTenant,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startRegistryApp,
  type TenantFixture,
} from '../registry/support.js';
import { grantSupport, startSupportSession } from '../support-access/support.js';
import { env } from '../support/db.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SUPPORT_TO = 'helpdesk@support.example';
const MESSAGE = 'Labels print blank on our Brother QL-820 since this morning.\nWe tried two rolls.';

/**
 * Help and support (M6-TOPS-06, ED-83) against the real database, direct and through PgBouncer: a signed-in person
 * (browser session or the phone app) sends a Contact support message; it is stored in the organisation under RLS,
 * audited, announced through the outbox, and the relay mails the support team (the organisation, the person, the
 * plan, the app and the message, never a secret) and confirms to the person. Validation `422`, the per-person limit
 * `429`, an API key and a support session refused, no credential `401`, the organisations kept apart.
 */
describe.skipIf(!dbEnabled)(
  `Help and support: Contact support (M6-TOPS-06, ED-83; ${mode})`,
  () => {
    let app: App;
    const tenancy = newTenancy();
    let A: TenantFixture;
    let B: TenantFixture;

    const relay = (tenantId: string) =>
      new OutboxRelay({
        tenancy: app.get(TenancyService, { strict: false }),
        tenants: async () => [{ tenantId }],
        subscribers: app.get(OutboxSubscribers, { strict: false }),
        logger: pino({ level: 'silent' }),
      }).runOnce();
    const mailsOf = (template: string, reference: string) =>
      testPorts.mail.sent.filter((m) => m.template === template && m.data.reference === reference);

    beforeAll(async () => {
      ({ app } = await startRegistryApp({
        SUPPORT_EMAIL: SUPPORT_TO,
        SUPPORT_REQUESTS_PER_HOUR: '5',
        ...(env.operatorUrl ? { OPERATOR_DATABASE_URL: env.operatorUrl } : {}),
      }));
      A = await createTenant(app, tenancy, 'Help');
      B = await createTenant(app, tenancy, 'HelpB');
    });

    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('stores the message, audits it and announces it; the relay mails support and the person', async () => {
      const res = await A.admin.post(
        '/v1/support/requests',
        { category: 'problem', message: `  ${MESSAGE}  ` },
        { headers: { 'user-agent': 'Mozilla/5.0 (e2e) Firefox/140.0', 'x-app-version': '0.6.7' } },
      );
      expect(res.status, res.raw).toBe(201);
      expect(res.body).toMatchObject({ category: 'problem', reply_to: A.adminEmail });
      expect(res.body.reference).toMatch(/^SR-[0-9A-HJKMNP-TV-Z]{8}$/);
      const id = res.body.id as string;

      const [row] = (
        await ownerTenantSql(
          A.tenantId,
          `select reference, category, message, app_version, user_agent from app.support_request where id = $1`,
          [id],
        )
      ).rows as Json[];
      expect(row).toEqual({
        reference: res.body.reference,
        category: 'problem',
        message: MESSAGE,
        app_version: '0.6.7',
        user_agent: 'Mozilla/5.0 (e2e) Firefox/140.0',
      });

      const audit = await auditRows(A.tenantId, `entity_id = '${id}'`);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'support.request.created',
        entity_type: 'support_request',
        actor_type: 'user',
      });
      expect(audit[0]!.diff?.after).toEqual({
        reference: res.body.reference,
        category: 'problem',
        message_length: MESSAGE.length,
        app_version: '0.6.7',
      });
      // the audit entry never holds the text of the message
      expect(JSON.stringify(audit[0])).not.toContain('Brother');
      expect(audit[0]!.request_id).toBe(res.headers['x-request-id']);

      const events = await outboxRows(A.tenantId, `aggregate_id = '${id}'`);
      expect(events).toEqual([
        {
          event_type: 'support_request.created',
          aggregate_type: 'support_request',
          aggregate_id: id,
          payload: { supportRequestId: id },
        },
      ]);

      // nothing is mailed until the relay delivers the event (the mail exists iff the message was stored)
      expect(mailsOf('support.request', res.body.reference)).toHaveLength(0);
      await relay(A.tenantId);
      const [toSupport] = mailsOf('support.request', res.body.reference);
      const [toPerson] = mailsOf('support.request-received', res.body.reference);
      expect(toSupport?.to).toBe(SUPPORT_TO);
      expect(toSupport?.data).toMatchObject({
        reference: res.body.reference,
        category: 'problem',
        message: MESSAGE,
        organisationName: A.name,
        organisationSlug: A.slug,
        organisationId: A.tenantId,
        userName: 'Admin Help',
        userEmail: A.adminEmail,
        userRoles: 'Administrator',
        plan: 'Enterprise (invoiced)',
        appVersion: '0.6.7',
        userAgent: 'Mozilla/5.0 (e2e) Firefox/140.0',
      });
      expect(toPerson?.to).toBe(A.adminEmail);
      expect(toPerson?.data).toMatchObject({ reference: res.body.reference, message: MESSAGE });

      // rendered: the reference in both subjects, the message kept as written, nothing secret
      const support = renderTemplate('support.request', 'en', toSupport!.data);
      expect(support.subject).toBe(
        `[${res.body.reference}] Something is not working from ${A.name}`,
      );
      expect(support.text).toContain(`Organisation: ${A.name} (slug ${A.slug}, id ${A.tenantId})`);
      expect(support.text).toContain(`From: Admin Help <${A.adminEmail}>`);
      expect(support.text).toContain(MESSAGE);
      expect(support.html).toContain('white-space:pre-wrap');
      const person = renderTemplate('support.request-received', 'en', toPerson!.data);
      expect(person.subject).toBe(`We received your message ${res.body.reference}`);
      expect(person.text).toContain('We reply by email');
      for (const mail of [support, person]) {
        expect(mail.text).not.toMatch(/csrf|cookie|token|password|secret|10\.\d+\.\d+\.\d+/i);
      }
      expect(JSON.stringify(toSupport!.data)).not.toContain(A.admin.csrf!);

      // a redelivery sends nothing more (the event is delivered once)
      await relay(A.tenantId);
      expect(mailsOf('support.request', res.body.reference)).toHaveLength(1);
    });

    it('refuses an invalid message with 422 and a pointer, storing nothing', async () => {
      const before = (
        await ownerTenantSql(A.tenantId, 'select count(*)::int as n from app.support_request')
      ).rows[0].n;
      for (const [body, pointer] of [
        [{ category: 'question', message: 'too short' }, '/message'],
        [{ category: 'question', message: `${' '.repeat(20)}abc` }, '/message'],
        [{ category: 'question', message: 'x'.repeat(5001) }, '/message'],
        [{ category: 'sales', message: 'A message long enough' }, '/category'],
        [{ message: 'A message long enough' }, '/category'],
      ] as const) {
        const res = await A.admin.post('/v1/support/requests', body);
        expect(res.status, JSON.stringify(body)).toBe(422);
        expect(res.body.code).toBe('validation');
        expect(res.body.errors.map((e: Json) => e.pointer)).toContain(pointer);
      }
      const extra = await A.admin.post('/v1/support/requests', {
        category: 'other',
        message: 'A message long enough',
        user_id: B.tenantId,
      });
      expect(extra.status).toBe(422);
      const after = (
        await ownerTenantSql(A.tenantId, 'select count(*)::int as n from app.support_request')
      ).rows[0].n;
      expect(after).toBe(before);
    });

    it('replays a retried send with the same Idempotency-Key once', async () => {
      const u = await createUser(app, A, 'viewer', 'idem');
      const key = `support-${Date.now()}`;
      const body = { category: 'question', message: 'How do we print labels for a new site?' };
      const first = await u.client.post('/v1/support/requests', body, {
        headers: { 'idempotency-key': key },
      });
      const again = await u.client.post('/v1/support/requests', body, {
        headers: { 'idempotency-key': key },
      });
      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.reference).toBe(first.body.reference);
      const rows = (
        await ownerTenantSql(
          A.tenantId,
          'select count(*)::int as n from app.support_request where user_id = $1',
          [u.id],
        )
      ).rows[0].n;
      expect(rows).toBe(1);
    });

    it('allows five messages per person an hour, then 429 with Retry-After; other people are not affected', async () => {
      const u = await createUser(app, A, 'viewer', 'limit');
      for (let i = 0; i < 5; i++) {
        const ok = await u.client.post('/v1/support/requests', {
          category: 'other',
          message: `Message number ${i} of the hour.`,
        });
        expect(ok.status, ok.raw).toBe(201);
      }
      const refused = await u.client.post('/v1/support/requests', {
        category: 'other',
        message: 'The sixth message of the hour.',
      });
      expect(refused.status).toBe(429);
      expect(refused.body.code).toBe('too-many-requests');
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(3500);
      expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(3600);
      const stored = (
        await ownerTenantSql(
          A.tenantId,
          'select count(*)::int as n from app.support_request where user_id = $1',
          [u.id],
        )
      ).rows[0].n;
      expect(stored).toBe(5);

      // an hour later the oldest no longer counts
      await ownerTenantSql(
        A.tenantId,
        `update app.support_request set created_at = created_at - interval '61 minutes'
        where id = (select id from app.support_request where user_id = $1 order by created_at limit 1)`,
        [u.id],
      );
      const later = await u.client.post('/v1/support/requests', {
        category: 'other',
        message: 'An hour later, one more.',
      });
      expect(later.status).toBe(201);

      // somebody else of the organisation still sends
      const other = await createUser(app, A, 'viewer', 'other');
      expect(
        (
          await other.client.post('/v1/support/requests', {
            category: 'billing',
            message: 'Can we pay by invoice next year?',
          })
        ).status,
      ).toBe(201);
    });

    it('works from the phone app; an API key and a support session are refused; no credential is 401', async () => {
      const u = await createUser(app, A, 'viewer', 'phone');
      const phone = await mobileSignIn(app, u.email, u.password, { tenantSlug: A.slug });
      const fromPhone = await phone.client.post(
        '/v1/support/requests',
        { category: 'question', message: 'Where do I find the loaner desk?', app_version: '0.6.7' },
        { headers: { 'user-agent': 'AssetTracker/0.6.7 (Android 15)' } },
      );
      expect(fromPhone.status, fromPhone.raw).toBe(201);
      expect(fromPhone.body.reply_to).toBe(u.email);

      const key = await A.admin.post('/v1/api-keys', {
        name: 'help-script',
        scopes: ['asset:read'],
      });
      expect(key.status).toBe(201);
      const script = new Client(app);
      script.bearer = key.body.secret;
      const byKey = await script.post('/v1/support/requests', {
        category: 'question',
        message: 'A script should not write to support.',
      });
      expect(byKey.status).toBe(403);
      expect(byKey.body.code).toBe('forbidden');

      const anonymous = new Client(app);
      const none = await anonymous.post('/v1/support/requests', {
        category: 'question',
        message: 'Nobody signed in here at all.',
      });
      expect(none.status).toBe(401);

      if (env.operatorUrl) {
        await grantSupport(A.admin, { level: 'allow_changes', duration: '1h' });
        const { browser } = await startSupportSession(app, A.tenantId);
        const bySupport = await browser.post('/v1/support/requests', {
          category: 'question',
          message: 'Support writing to support as the customer.',
        });
        expect(bySupport.status).toBe(403);
        expect(bySupport.body.code).toBe('support-not-allowed');
        await A.admin.del('/v1/settings/support-access');
      }
    });

    it("keeps the organisations apart: B never sees A's messages, and the mails name the sender's organisation", async () => {
      const fromB = await B.admin.post('/v1/support/requests', {
        category: 'billing',
        message: 'Organisation B asks about its invoice.',
      });
      expect(fromB.status).toBe(201);
      const [aRow] = (
        await ownerTenantSql(A.tenantId, 'select id::text as id from app.support_request limit 1')
      ).rows as Json[];

      // under B's row-level security A's messages do not exist, and B's own are there
      const seenByB = await tenancy.withTenantTx(
        { tenantId: B.tenantId, locationScope: null },
        (trx) =>
          trx.$queryRaw<Array<{ id: string; tenant_id: string }>>`
          select id::text as id, tenant_id::text as tenant_id from app.support_request`,
      );
      expect(seenByB.map((r) => r.id)).toEqual([fromB.body.id]);
      expect(seenByB.map((r) => r.id)).not.toContain(aRow!.id);

      // the same reference in A is a different message: references are unique per organisation only
      const total = (
        await ownerSql('select count(*)::int as n from app.support_request where id = $1', [
          aRow!.id,
        ])
      ).rows[0].n;
      expect(total).toBe(0); // the owner without a tenant context sees nothing (FORCE RLS)

      await relay(B.tenantId);
      const [mail] = mailsOf('support.request', fromB.body.reference);
      expect(mail?.data).toMatchObject({
        organisationId: B.tenantId,
        organisationSlug: B.slug,
        userEmail: B.adminEmail,
      });
    });
  },
);
