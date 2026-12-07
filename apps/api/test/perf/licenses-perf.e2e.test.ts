import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
} from '../registry/support.js';

/**
 * M5-LIC (ED-66) speed check: 5,000 licences with 50,000 seats (10 per licence, held by 10 people). Measures the
 * licence list (default sort, sorted by expiry, the over-assigned and free-seat filters, a search), the seats of
 * one licence and one assignment, through `app.inject`. Budgets are enforced with `PERF=1` (a quiet machine);
 * otherwise they are ten times wider (shared CI database).
 */
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
const LICENSES = 5_000;
const SEATS_EACH = 10;
const BUDGET = { list: 300, filter: 500, seats: 200, assign: 200 } as const;
const limit = (budget: number): number => (ENFORCE ? budget : budget * 10);

describe.skipIf(!dbEnabled)(
  `licence performance (${LICENSES} licences, ${LICENSES * SEATS_EACH} seats)`,
  () => {
    const tenancy = newTenancy();
    let app: App;
    let T: TenantFixture;
    let firstLicense = '';
    const results: Record<string, number> = {};

    beforeAll(async () => {
      ({ app } = await startRegistryApp());
      T = await createTenant(app, tenancy, 'licperf');
      await ownerTenantSql(
        T.tenantId,
        `insert into app.person (id, tenant_id, company_id, display_name, kind)
         select gen_random_uuid(), $1::uuid, (select id from app.company where is_default), 'Perf person ' || g, 'employee'
           from generate_series(1, $2::int) g`,
        [T.tenantId, SEATS_EACH + 1],
      );
      // every 10th licence has 9 seats for 10 holders (over-assigned), the others 12 (free seats)
      await ownerTenantSql(
        T.tenantId,
        `insert into app.license (id, tenant_id, company_id, name, seats, expiration_date)
         select gen_random_uuid(), $1::uuid, (select id from app.company where is_default),
                'Perf licence ' || lpad(g::text, 5, '0'), 12,
                case when g % 3 = 0 then null else current_date + (g % 400) end
           from generate_series(1, $2::int) g`,
        [T.tenantId, LICENSES],
      );
      await ownerTenantSql(
        T.tenantId,
        `insert into app.license_seat (id, tenant_id, license_id, person_id)
         select gen_random_uuid(), $1::uuid, l.id, p.id
           from app.license l
          cross join (select id from app.person where display_name like 'Perf person %' order by display_name limit $2) p`,
        [T.tenantId, SEATS_EACH],
      );
      // over-assign every 10th licence (allowed by lowering the seats at a renewal)
      await ownerTenantSql(T.tenantId, `update app.license set seats = 9 where name ~ '0$'`);
      await ownerTenantSql(T.tenantId, 'analyze app.license; analyze app.license_seat');
      firstLicense = (
        await ownerTenantSql(T.tenantId, `select id from app.license order by name limit 1`)
      ).rows[0].id as string;
    }, 300_000);
    afterAll(async () => {
      mkdirSync(join(process.cwd(), 'test-results'), { recursive: true });
      writeFileSync(
        join(process.cwd(), 'test-results', 'licenses-perf.json'),
        JSON.stringify(
          { enforce: ENFORCE, licenses: LICENSES, seats: LICENSES * SEATS_EACH, results },
          null,
          2,
        ),
      );
      await app.close();
      await tenancy.onModuleDestroy();
    });

    async function timed(name: string, url: string): Promise<Record<string, unknown>> {
      await T.admin.get(url); // warm
      const t0 = performance.now();
      const res = await T.admin.get(url);
      results[name] = Math.round(performance.now() - t0);
      expect(res.status, res.raw.slice(0, 300)).toBe(200);
      return res.body as Record<string, unknown>;
    }

    it('lists, filters, reads seats and assigns within the budget', async () => {
      const page = await timed('listMs', '/v1/licenses?limit=50&include_total=true');
      expect((page.page as { total: number }).total).toBe(LICENSES);
      await timed('listByExpiryMs', '/v1/licenses?limit=50&sort=expiration_date');
      const over = await timed(
        'overAssignedMs',
        '/v1/licenses?limit=50&over_assigned=true&include_total=true',
      );
      expect((over.page as { total: number }).total).toBe(LICENSES / 10);
      await timed('freeSeatsMs', '/v1/licenses?limit=50&has_free_seats=true');
      await timed('expiringMs', '/v1/licenses?limit=50&expiring_within_days=30');
      await timed('searchMs', '/v1/licenses?limit=50&q=licence%2004');
      const seats = await timed('seatsMs', `/v1/licenses/${firstLicense}/seats?limit=50&state=all`);
      expect(seats.data).toHaveLength(SEATS_EACH);

      const person = (
        await ownerTenantSql(
          T.tenantId,
          `select id from app.person where display_name like 'Perf person %' order by display_name desc limit 1`,
        )
      ).rows[0].id as string;
      const t0 = performance.now();
      const res = await T.admin.post(
        `/v1/licenses/${firstLicense}/seats`,
        { person_id: person },
        { headers: { 'idempotency-key': `perf-${randomUUID()}` } },
      );
      results.assignMs = Math.round(performance.now() - t0);
      expect(res.status, res.raw).toBe(201);

      expect(results.listMs).toBeLessThan(limit(BUDGET.list));
      expect(results.listByExpiryMs).toBeLessThan(limit(BUDGET.list));
      expect(results.overAssignedMs).toBeLessThan(limit(BUDGET.filter));
      expect(results.freeSeatsMs).toBeLessThan(limit(BUDGET.filter));
      expect(results.expiringMs).toBeLessThan(limit(BUDGET.list));
      expect(results.searchMs).toBeLessThan(limit(BUDGET.list));
      expect(results.seatsMs).toBeLessThan(limit(BUDGET.seats));
      expect(results.assignMs).toBeLessThan(limit(BUDGET.assign));
    }, 300_000);
  },
);
