import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ERASED_NAME,
  ERASED_SUPPORT_MESSAGE,
  erasePerson,
  type ErasePersonResult,
} from '../../src/retention/index.js';
import { ownerSql } from '../auth/support.js';
import { csvObjects, runExportJob, unzip } from '../data-export/support.js';
import { fetchUrl, startFilesApp, type FilesHarness } from '../files/support.js';
import {
  createTenant,
  createUser,
  newTenancy,
  ownerTenantSql,
  type TenantFixture,
  type UserFixture,
} from '../registry/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { dbEnabled, env, mode } from '../support/db.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const UA = 'Mozilla/5.0 (e2e erasure) Firefox/140.0';

/**
 * ED-83 amendment (founder 2026-12-11; migration 0720): erasing a person (ED-62, the retention role) clears the
 * personal content of their Contact support messages in the organisation's own table: the text becomes
 * "[Message erased]" and the user agent goes, while the row keeps its reference, category, app version, time and
 * login (now "Erased person"); someone else's message is untouched; the operator console's copies are deleted (0700);
 * a second run changes nothing; the full data export still runs and carries the marker. Direct and through PgBouncer.
 * The erasure after "Delete my account" (ED-80) runs the same code (test/auth/account-deletion.e2e.test.ts).
 */
describe.skipIf(!dbEnabled || !env.retentionUrl)(
  `person erasure: Contact support messages (ED-83; ${mode})`,
  () => {
    const tenancy = newTenancy();
    let h: FilesHarness;
    let A: TenantFixture;
    let tech: UserFixture;
    let personId: string;
    const mine: Json[] = [];
    let theirs: Json;

    const rows = async (ids: string[]) =>
      (
        await ownerTenantSql(
          A.tenantId,
          `select id::text as id, user_id::text as user_id, reference, category, message, app_version, user_agent,
                created_at
           from app.support_request where id = any ($1::uuid[]) order by created_at, id`,
          [ids],
        )
      ).rows as Json[];
    const lookups = async (ids: string[]) =>
      (
        await ownerSql(
          `select id::text as id from identity.support_request_lookup where id = any ($1::uuid[])`,
          [ids],
        )
      ).rows as Json[];
    const erase = async (): Promise<ErasePersonResult> => {
      const retention = newTenancy(env.retentionUrl!, 2);
      try {
        return await erasePerson(
          { retention, storage: h.storage },
          { slug: A.slug, who: personId, confirm: personId, actor: { subject: 'e2e' } },
        );
      } finally {
        await retention.onModuleDestroy();
      }
    };

    beforeAll(async () => {
      h = await startFilesApp({ driver: 'local', scanner: 'fake' });
      A = await createTenant(h.app, tenancy, 'SrErase');
      tech = await createUser(h.app, A, 'technician', 'srerase');
      const [person] = (
        await ownerTenantSql(
          A.tenantId,
          'select id::text as id from app.person where user_id = $1',
          [tech.id],
        )
      ).rows as Json[];
      personId = person!.id as string;
      for (const [category, message] of [
        ['problem', 'The scanner on my phone shows a black screen, Pixel 8.'],
        ['billing', 'Please send the invoice for December to me at home.'],
      ] as const) {
        const res = await tech.client.post(
          '/v1/support/requests',
          { category, message, app_version: '0.6.8' },
          { headers: { 'user-agent': UA } },
        );
        expect(res.status, res.raw).toBe(201);
        mine.push(res.body as Json);
      }
      const other = await A.admin.post(
        '/v1/support/requests',
        { category: 'question', message: 'How do I add a second location to our plan?' },
        { headers: { 'user-agent': UA } },
      );
      expect(other.status, other.raw).toBe(201);
      theirs = other.body as Json;
    });

    afterAll(async () => {
      await h?.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it("clears the person's messages and user agent, keeps the rows, leaves the others; the copies go", async () => {
      const ids = mine.map((m) => m.id as string);
      const before = await rows(ids);
      const theirsBefore = await rows([theirs.id]);
      expect(before.map((r) => r.user_agent)).toEqual([UA, UA]);
      expect(await lookups([...ids, theirs.id])).toHaveLength(3);

      const result = await erase();
      expect(result.cleared).toEqual({ 'app.support_request': 2 });
      expect(result.deleted['identity.support_request_lookup']).toBe(2);

      const after = await rows(ids);
      expect(after).toEqual(
        before.map((r) => ({ ...r, message: ERASED_SUPPORT_MESSAGE, user_agent: null })),
      );
      // the row still belongs to the (erased) login, which now reads "Erased person"
      const [user] = (
        await ownerTenantSql(
          A.tenantId,
          'select display_name from app.user_account where id = $1',
          [tech.id],
        )
      ).rows as Json[];
      expect(user!.display_name).toBe(ERASED_NAME);
      // someone else's message is untouched, and so is its console copy
      expect(await rows([theirs.id])).toEqual(theirsBefore);
      expect((await lookups([...ids, theirs.id])).map((r) => r.id)).toEqual([theirs.id]);
      // the control-plane record counts the cleared rows, never their text
      const audit = await ownerSql(
        `select detail from identity.operator_audit
          where action = 'operator.person.erased' and tenant_id = $1 and detail->>'person_id' = $2`,
        [A.tenantId, personId],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].detail.cleared).toEqual({ 'app.support_request': 2 });
      expect(JSON.stringify(audit.rows[0].detail)).not.toContain('Pixel');
    });

    it('a second run changes nothing', async () => {
      const ids = mine.map((m) => m.id as string);
      const before = await rows([...ids, theirs.id]);
      const again = await erase();
      expect(again.cleared).toEqual({});
      expect(again.deleted['identity.support_request_lookup']).toBeUndefined();
      expect(await rows([...ids, theirs.id])).toEqual(before);
    });

    it('the full data export still runs and shows the marker for the erased person', async () => {
      const created = await A.admin.post('/v1/data-exports', {});
      expect(created.status, created.raw).toBe(202);
      await runExportJob(h, A.tenantId, created.body.id as string);
      const got = await A.admin.get(`/v1/data-exports/${created.body.id}`);
      expect(got.body.status, JSON.stringify(got.body)).toBe('succeeded');
      const link = await A.admin.post(`/v1/data-exports/${created.body.id}/download`, {});
      expect(link.status, link.raw).toBe(200);
      const zip = await fetchUrl(h, link.body.url as string);
      expect(zip.status).toBe(200);
      const files = await unzip(zip.body);
      const csv = csvObjects(files.get('data/support_requests.csv'));
      const byId = new Map(csv.map((r) => [r.id, r]));
      for (const m of mine) {
        expect(byId.get(m.id)).toMatchObject({
          reference: m.reference,
          message: ERASED_SUPPORT_MESSAGE,
          user_agent: '',
        });
      }
      expect(byId.get(theirs.id)?.message).toBe('How do I add a second location to our plan?');
      const bundle = JSON.parse(files.get('data.json')!.toString('utf8')) as Json;
      const json = (bundle.entities.support_requests as Json[]).filter((r) =>
        mine.some((m) => m.id === r.id),
      );
      expect(json.map((r) => [r.message, r.user_agent])).toEqual([
        [ERASED_SUPPORT_MESSAGE, null],
        [ERASED_SUPPORT_MESSAGE, null],
      ]);
      expect(files.get('data/support_requests.csv')!.toString('utf8')).not.toContain('Pixel');
    });
  },
);
