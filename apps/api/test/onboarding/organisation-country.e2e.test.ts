import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { financialYearOf, dayInZone } from '@assettracker/schemas';
import { dbEnabled, ownerSql } from '../auth/support.js';
import { mode } from '../support/db.js';
import { bootstrapTenant } from '../../src/bootstrap/bootstrap-tenant.js';
import { IdentityDb } from '../../src/identity/index.js';
import {
  type App,
  type Json,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  newAsset,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';

/**
 * 0.8.0 (ED-86, plan decision 37): the organisation's country, first day of the week and financial year start
 * (settings, audit, `/v1/auth/me`, a new organisation's defaults), what they change (the weeks of the Reports overview,
 * the depreciation of the financial year), and billing details for any country (India exactly as in ED-85). Direct and
 * through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled)(
  `the organisation's country and billing details for any country (${mode})`,
  () => {
    const tenancy = newTenancy();
    let app: App;
    let t: TenantFixture;
    const a = () => t.admin;

    beforeAll(async () => {
      ({ app } = await startRegistryApp());
      t = await createTenant(app, tenancy, 'country');
    });
    afterAll(async () => {
      await app.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    const settings = async () => {
      const got = await a().get('/v1/settings/organisation');
      expect(got.status, got.raw).toBe(200);
      return got;
    };
    const put = (body: Json, etag: unknown) =>
      a().put('/v1/settings/organisation', body, { headers: { 'if-match': String(etag) } });

    describe('the organisation settings', () => {
      it('GET has the country, first day of the week and financial year start; me.tenant too', async () => {
        const got = await settings();
        // a fixture organisation without a hint: India, its week (Sunday) and its year (April)
        expect(got.body).toMatchObject({
          country: 'IN',
          first_day_of_week: 7,
          financial_year_start_month: 4,
        });
        const me = await a().get('/v1/auth/me');
        expect(me.body.tenant).toMatchObject({
          country: 'IN',
          first_day_of_week: 7,
          financial_year_start_month: 4,
        });
      });

      it('PUT changes them, audited with the members that changed; left out = unchanged; stored data untouched', async () => {
        const got = await settings();
        const changed = await put(
          {
            name: got.body.name,
            base_currency: got.body.base_currency,
            country: 'GB',
            first_day_of_week: 1,
            financial_year_start_month: 4,
          },
          got.headers.etag,
        );
        expect(changed.status, changed.raw).toBe(200);
        expect(changed.body).toMatchObject({
          country: 'GB',
          first_day_of_week: 1,
          financial_year_start_month: 4,
          // the country changes no other setting
          base_currency: got.body.base_currency,
          time_zone: got.body.time_zone,
        });
        const audit = (await auditRows(t.tenantId, `action = 'tenant.updated'`)).at(-1)!;
        expect(audit.diff?.before).toEqual({ country: 'IN', first_day_of_week: 7 });
        expect(audit.diff?.after).toEqual({ country: 'GB', first_day_of_week: 1 });

        // a client from before 0.8.0 keeps all three
        const old = await put(
          { name: `${got.body.name} B`, base_currency: got.body.base_currency },
          changed.headers.etag,
        );
        expect(old.status, old.raw).toBe(200);
        expect(old.body).toMatchObject({
          country: 'GB',
          first_day_of_week: 1,
          financial_year_start_month: 4,
        });
      });

      it('refuses an unknown country, a day outside 1-7 and a month outside 1-12, at their members', async () => {
        const got = await settings();
        for (const [extra, pointer] of [
          [{ country: 'XX' }, '/country'],
          [{ country: 'gb' }, '/country'],
          [{ first_day_of_week: 0 }, '/first_day_of_week'],
          [{ first_day_of_week: 8 }, '/first_day_of_week'],
          [{ financial_year_start_month: 13 }, '/financial_year_start_month'],
          [{ financial_year_start_month: 1.5 }, '/financial_year_start_month'],
        ] as const) {
          const bad = await put(
            { name: got.body.name, base_currency: got.body.base_currency, ...extra },
            got.headers.etag,
          );
          expect(bad.status, JSON.stringify(extra)).toBe(422);
          expect(bad.body.errors[0].pointer).toBe(pointer);
        }
        expect((await settings()).body.country).toBe(got.body.country);
      });
    });

    it("a new organisation's defaults follow its country (and the currency unless given)", async () => {
      const boot = async (country: string | null, label: string, baseCurrency?: string) => {
        const res = await bootstrapTenant(
          { tenancy, identity: app.get(IdentityDb) },
          {
            name: `Country ${label}`,
            adminEmail: `${unique('o')}@country.example`.toLowerCase(),
            slug: `ct-${label}-${unique('s')
              .toLowerCase()
              .replace(/[^a-z0-9]/g, '')}`.slice(0, 40),
            country,
            ...(baseCurrency ? { baseCurrency } : {}),
          },
        );
        return (
          await ownerTenantSql(
            res.tenantId,
            `select country, base_currency, first_day_of_week, financial_year_start_month from app.tenant`,
          )
        ).rows[0];
      };
      expect(await boot('US', 'us')).toEqual({
        country: 'US',
        base_currency: 'USD',
        first_day_of_week: 7,
        financial_year_start_month: 1,
      });
      expect(await boot('DE', 'de')).toEqual({
        country: 'DE',
        base_currency: 'EUR',
        first_day_of_week: 1,
        financial_year_start_month: 1,
      });
      expect(await boot('ae', 'ae')).toEqual({
        country: 'AE',
        base_currency: 'AED',
        first_day_of_week: 1,
        financial_year_start_month: 1,
      });
      expect(await boot('Atlantis', 'bad')).toEqual({
        country: 'IN',
        base_currency: 'INR',
        first_day_of_week: 7,
        financial_year_start_month: 4,
      });
      expect(await boot('JP', 'jpusd', 'USD')).toMatchObject({
        country: 'JP',
        base_currency: 'USD',
      });
    });

    it('migration 0815: every organisation has a country, a week day and a month in range', async () => {
      const res = await ownerSql(
        `select count(*)::int as bad from app.tenant
        where country !~ '^[A-Z]{2}$' or first_day_of_week not between 1 and 7
           or financial_year_start_month not between 1 and 12`,
      );
      expect(res.rows[0]!.bad).toBe(0);
    });

    describe('what they change', () => {
      let o: TenantFixture;
      let categoryId: string;
      beforeAll(async () => {
        o = await createTenant(app, tenancy, 'countryuse', { timeZone: 'UTC', country: 'US' });
        categoryId = (await basics(o)).categoryId;
      });
      const setTenant = (sql: string, values: unknown[]) => ownerTenantSql(o.tenantId, sql, values);

      it("the Reports overview's weeks start on the organisation's first day", async () => {
        // 2026-11-12 is a Thursday; by week the buckets start on Sunday (US), then on Monday
        const weeks = async () => {
          const res = await o.admin.get(
            '/v1/reports/overview?from=2026-11-12&to=2026-12-02&interval=week',
          );
          expect(res.status, res.raw).toBe(200);
          return {
            first: res.body.first_day_of_week as number,
            starts: (res.body.buckets as Json[]).map((b) => b.start as string),
          };
        };
        expect(await weeks()).toEqual({
          first: 7,
          starts: ['2026-11-12', '2026-11-15', '2026-11-22', '2026-11-29'],
        });
        const asset = await newAsset(o.admin, categoryId, { name: unique('Week') });
        // a Sunday: the first day of its week (Sunday start), the last of its week (Monday start)
        await setTenant(`update app.asset set created_at = '2026-11-22T10:00:00Z' where id = $1`, [
          asset.id,
        ]);
        const counts = async () => {
          const res = await o.admin.get(
            '/v1/reports/overview?from=2026-11-12&to=2026-12-02&interval=week',
          );
          return (res.body.charts as Json[])
            .flatMap((c) => c.series as Json[])
            .find((s) => s.key === 'new_assets')!.values as number[];
        };
        expect(await counts()).toEqual([0, 0, 1, 0]);
        await setTenant(`update app.tenant set first_day_of_week = 1`, []);
        expect(await weeks()).toEqual({
          first: 1,
          starts: ['2026-11-12', '2026-11-16', '2026-11-23', '2026-11-30'],
        });
        expect(await counts()).toEqual([0, 1, 0, 0]);
      });

      it('the depreciation of the current financial year (an asset, and the report column with its total)', async () => {
        const today = dayInZone('UTC');
        await setTenant(`update app.tenant set financial_year_start_month = 4`, []);
        const fy = financialYearOf(today, 4);
        // bought 24 months before the start of the financial year, 60 months, 1,200.00 down to 0: 20.00 a month
        const start = new Date(`${fy.start}T00:00:00Z`);
        const bought = new Date(Date.UTC(start.getUTCFullYear() - 2, start.getUTCMonth(), 1))
          .toISOString()
          .slice(0, 10);
        const asset = await newAsset(o.admin, categoryId, {
          name: unique('Dep'),
          purchase_date: bought,
          purchase_cost: { amount_minor: 120_000, currency: 'USD' },
          depreciation_months: 60,
        });
        const dep = await o.admin.get(`/v1/assets/${asset.id}/depreciation`);
        expect(dep.status, dep.raw).toBe(200);
        const elapsedThisYear =
          (Number(today.slice(0, 4)) - start.getUTCFullYear()) * 12 +
          Number(today.slice(5, 7)) -
          (start.getUTCMonth() + 1);
        expect(dep.body.financial_year_start).toBe(fy.start);
        expect(dep.body.depreciated_this_financial_year).toEqual({
          amount_minor: elapsedThisYear * 2_000,
          currency: 'USD',
        });
        // the year starting in January: more of this year's months
        await setTenant(`update app.tenant set financial_year_start_month = 1`, []);
        const jan = await o.admin.get(`/v1/assets/${asset.id}/depreciation`);
        expect(jan.body.financial_year_start).toBe(`${today.slice(0, 4)}-01-01`);
        expect(jan.body.depreciated_this_financial_year.amount_minor).toBe(
          (Number(today.slice(5, 7)) - 1) * 2_000,
        );

        const report = await o.admin.get('/v1/reports/depreciation');
        expect(report.status, report.raw).toBe(200);
        const row = (report.body.data as Json[]).find((r) => r.ref_id === asset.id)!;
        expect(row.values.depreciated_this_year).toEqual({
          amount_minor: (Number(today.slice(5, 7)) - 1) * 2_000,
          currency: 'USD',
        });
        const total = (report.body.totals as Json[]).find((x) => x.currency === 'USD')!;
        expect(total.values.depreciated_this_year).toEqual(row.values.depreciated_this_year);
      });
    });

    describe('billing details for any country', () => {
      const save = (body: Json) => a().put('/v1/plan/billing-details', body);
      const base = { legal_name: 'Payer Ltd', address_line1: '1 Main Street', city: 'Springfield' };

      it('India: exactly as before (state required, GSTIN checked), and the new members mirror it', async () => {
        const noState = await save({ ...base, country: 'IN' });
        expect([noState.status, noState.body.errors[0].pointer]).toEqual([422, '/state_code']);
        const ok = await save({
          ...base,
          country: 'IN',
          state_code: '19',
          gstin: '19AAACR5055K1Z4',
        });
        expect(ok.status, ok.raw).toBe(200);
        expect(ok.body).toMatchObject({
          country: 'IN',
          state_code: '19',
          region: '19',
          gstin: '19AAACR5055K1Z4',
          tax_id_type: 'in_gstin',
          tax_id: '19AAACR5055K1Z4',
          postal_code: null,
        });
        // through the new members
        const viaNew = await save({
          ...base,
          country: 'IN',
          region: '27',
          tax_id_type: 'in_gstin',
          tax_id: '27AAPFU0939F1ZV',
        });
        expect(viaNew.status, viaNew.raw).toBe(200);
        expect(viaNew.body).toMatchObject({
          state_code: '27',
          gstin: '27AAPFU0939F1ZV',
          tax_id_type: 'in_gstin',
        });
      });

      it('the United States: a state from the list and a ZIP code are required; an EIN', async () => {
        const missing = await save({ ...base, country: 'US' });
        expect(missing.status).toBe(422);
        expect((missing.body.errors as Json[]).map((e) => e.pointer).sort()).toEqual([
          '/postal_code',
          '/region',
        ]);
        const wrong = await save({ ...base, country: 'US', region: 'ZZ', postal_code: '1234' });
        expect((wrong.body.errors as Json[]).map((e) => e.pointer).sort()).toEqual([
          '/postal_code',
          '/region',
        ]);
        const ok = await save({
          ...base,
          country: 'US',
          region: 'ma',
          postal_code: '01103',
          tax_id_type: 'us_ein',
          tax_id: '123456789',
        });
        expect(ok.status, ok.raw).toBe(200);
        expect(ok.body).toMatchObject({
          country: 'US',
          region: 'MA',
          state_code: null,
          postal_code: '01103',
          gstin: null,
          tax_id_type: 'us_ein',
          tax_id: '12-3456789',
        });
        const audit = (await auditRows(t.tenantId, `action = 'plan.billing_details_updated'`)).at(
          -1,
        )!;
        expect(audit.diff?.after).toMatchObject({
          country: 'US',
          region: 'MA',
          tax_id_type: 'us_ein',
          tax_id: 'set',
        });
      });

      it('Germany: a 5-digit postal code, a free region, an EU VAT number; any script', async () => {
        const ok = await save({
          legal_name: 'Grünwald Schulverbund e.V.',
          address_line1: 'Hauptstraße 5',
          city: 'München',
          postal_code: '80331',
          region: 'Bayern',
          country: 'DE',
          tax_id_type: 'eu_vat',
          tax_id: 'de 123 456 789',
        });
        expect(ok.status, ok.raw).toBe(200);
        expect(ok.body).toMatchObject({
          legal_name: 'Grünwald Schulverbund e.V.',
          region: 'Bayern',
          tax_id: 'DE123456789',
        });
        const gst = await save({
          ...base,
          country: 'DE',
          postal_code: '80331',
          gstin: '19AAACR5055K1Z4',
        });
        expect([gst.status, gst.body.errors[0].pointer]).toEqual([422, '/gstin']);
        const other = await save({
          ...base,
          country: 'DE',
          postal_code: '80331',
          tax_id_type: 'ae_trn',
          tax_id: '100123456700003',
        });
        expect([other.status, other.body.errors[0].pointer]).toEqual([422, '/tax_id_type']);
        const ar = await save({
          legal_name: 'مدرسة الواحة',
          address_line1: 'شارع الشيخ زايد',
          city: 'دبي',
          country: 'AE',
          tax_id_type: 'ae_trn',
          tax_id: '100123456700003',
        });
        expect(ar.status, ar.raw).toBe(200);
        expect(ar.body).toMatchObject({ city: 'دبي', region: null, tax_id_type: 'ae_trn' });
        // the operator's paying-country column reads it (the database row)
        const row = await ownerSql(
          `select country, region, tax_id_type, tax_id, gstin, state_code from identity.billing_profile where tenant_id = $1`,
          [t.tenantId],
        );
        expect(row.rows[0]).toEqual({
          country: 'AE',
          region: null,
          tax_id_type: 'ae_trn',
          tax_id: '100123456700003',
          gstin: null,
          state_code: null,
        });
      });

      it('a non-India billing address is an export only when the card is foreign (GST rule of 2026-12-15)', async () => {
        const got = await a().get('/v1/plan/billing-details');
        expect(got.body.country).toBe('AE');
        // the payment decides (the provider's report of the card), never the typed country: a foreign card is an
        // export without GST; an Indian card (or no report) pays IGST
        const { supplyForPayment } = await import('../../src/billing/gst.js');
        const customer = { country: got.body.country, stateCode: got.body.state_code };
        expect(
          supplyForPayment(customer, '19', { currency: 'INR', international: true }),
        ).toMatchObject({ supplyType: 'export' });
        expect(
          supplyForPayment(customer, '19', { currency: 'INR', international: null }),
        ).toMatchObject({ supplyType: 'inter_state', placeOfSupply: 'India' });
      });
    });
  },
);
