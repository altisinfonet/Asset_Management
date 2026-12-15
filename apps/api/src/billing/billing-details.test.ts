import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FINANCIAL_YEAR_START_MONTH,
  GST_STATES as SHARED_GST_STATES,
  gstinValid as sharedGstinValid,
} from '@assettracker/schemas';
import { describe, expect, it } from 'vitest';
import { billingDetailsSchema } from './billing-details.js';
import { GST_STATES, gstinValid } from './gst.js';

const base = {
  legal_name: 'Riverside School Trust',
  address_line1: '12 Park Street',
  city: 'Kolkata',
};
const parse = (body: Record<string, unknown>) =>
  billingDetailsSchema.safeParse({ ...base, ...body });
const paths = (body: Record<string, unknown>) => {
  const r = parse(body);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('/'));
};

describe('billing details for any country (0.8.0, ED-86)', () => {
  it('India: exactly ED-85 (state required, GSTIN checked against it, PIN code optional and unchecked)', () => {
    expect(paths({ country: 'IN' })).toEqual(['state_code']);
    expect(parse({ country: 'IN', state_code: '19', postal_code: 'anything' }).data).toMatchObject({
      state_code: '19',
      region: null,
      postal_code: 'anything',
      gstin: null,
      tax_id_type: null,
      tax_id: null,
    });
    expect(parse({ country: 'IN', state_code: '19', gstin: '19aaacr5055k1z4' }).data?.gstin).toBe(
      '19AAACR5055K1Z4',
    );
    expect(paths({ country: 'IN', state_code: '27', gstin: '19AAACR5055K1Z4' })).toEqual(['gstin']);
    expect(paths({ country: 'IN', state_code: '19', gstin: '19AAACR5055K1Z5' })).toEqual(['gstin']);
    // country defaults to India, as before
    expect(paths({ state_code: '19' })).toEqual([]);
  });

  it('India through the new members: region is the GST state, in_gstin is the GSTIN', () => {
    const r = parse({
      country: 'IN',
      region: '19',
      tax_id_type: 'in_gstin',
      tax_id: '19AAACR5055K1Z4',
    });
    expect(r.data).toMatchObject({
      state_code: '19',
      region: null,
      gstin: '19AAACR5055K1Z4',
      tax_id: null,
    });
    expect(paths({ country: 'IN', region: 'WB' })).toEqual(['region']);
    expect(paths({ country: 'IN', state_code: '19', region: '27' })).toEqual(['region']);
    expect(
      paths({ country: 'IN', region: '27', tax_id_type: 'in_gstin', tax_id: '19AAACR5055K1Z4' }),
    ).toEqual(['tax_id']);
    expect(
      paths({
        country: 'IN',
        state_code: '19',
        gstin: '19AAACR5055K1Z4',
        tax_id_type: 'other',
        tax_id: 'x',
      }),
    ).toEqual(['tax_id']);
  });

  it('the United States: state from the list and a ZIP code required; an EIN', () => {
    expect(paths({ country: 'US' }).sort()).toEqual(['postal_code', 'region']);
    expect(paths({ country: 'US', region: 'XX', postal_code: '95014' })).toEqual(['region']);
    expect(paths({ country: 'US', region: 'CA', postal_code: '9501' })).toEqual(['postal_code']);
    const ok = parse({
      country: 'US',
      region: 'ca',
      postal_code: '95014',
      tax_id_type: 'us_ein',
      tax_id: '123456789',
    });
    expect(ok.data).toMatchObject({
      region: 'CA',
      state_code: null,
      tax_id_type: 'us_ein',
      tax_id: '12-3456789',
    });
    expect(
      paths({ country: 'US', region: 'CA', postal_code: '95014', gstin: '19AAACR5055K1Z4' }),
    ).toEqual(['gstin']);
  });

  it('Germany: postal code of 5 digits, free region, an EU VAT number with its prefix; any script', () => {
    expect(paths({ country: 'DE' })).toEqual(['postal_code']);
    const ok = parse({
      country: 'DE',
      legal_name: 'Schule Grünwald gGmbH',
      address_line1: 'Hauptstraße 5',
      city: 'München',
      postal_code: '80331',
      region: 'Bayern',
      tax_id_type: 'eu_vat',
      tax_id: '123456789',
    });
    expect(ok.data).toMatchObject({
      region: 'Bayern',
      tax_id_type: 'eu_vat',
      tax_id: 'DE123456789',
    });
    expect(
      paths({ country: 'DE', postal_code: '80331', tax_id_type: 'gb_vat', tax_id: 'GB123456789' }),
    ).toEqual(['tax_id_type']);
    expect(
      paths({ country: 'DE', postal_code: '80331', tax_id_type: 'eu_vat', tax_id: 'DE1' }),
    ).toEqual(['tax_id']);
    expect(paths({ country: 'DE', postal_code: '80331', tax_id_type: 'eu_vat' })).toEqual([
      'tax_id',
    ]);
    expect(paths({ country: 'DE', postal_code: '80331', tax_id: 'DE123456789' })).toEqual([
      'tax_id_type',
    ]);
  });

  it('a country without a known format: everything optional, `other` tax IDs in any script', () => {
    const ok = parse({
      country: 'AE',
      legal_name: 'مدرسة الواحة',
      city: 'دبي',
      tax_id_type: 'ae_trn',
      tax_id: '100123456700003',
    });
    expect(ok.success).toBe(true);
    expect(
      parse({ country: 'KE', tax_id_type: 'other', tax_id: 'P051234567Q' }).data,
    ).toMatchObject({
      tax_id_type: 'other',
      tax_id: 'P051234567Q',
      postal_code: null,
      region: null,
    });
  });

  it("the shared GST data is the API's (India never changes by accident)", () => {
    expect(SHARED_GST_STATES).toEqual(GST_STATES);
    for (const g of ['19AAACR5055K1Z4', '19AAACR5055K1Z5', '27AAPFU0939F1ZV', 'X']) {
      expect(sharedGstinValid(g)).toBe(gstinValid(g));
    }
  });

  it('migration 0815 fills the financial year of existing organisations with the shared table', () => {
    const sql = readFileSync(
      join(import.meta.dirname, '../../migrations/0815_organisation_country.sql'),
      'utf8',
    );
    const pairs = Object.fromEntries(
      [...sql.matchAll(/when '([A-Z]{2})' then (\d+)/g)].map((m) => [m[1]!, Number(m[2])]),
    );
    expect(pairs).toEqual(FINANCIAL_YEAR_START_MONTH);
    expect(sql).toMatch(/financial_year_start_month smallint not null default 4/);
    expect(FINANCIAL_YEAR_START_MONTH.IN).toBe(4);
  });
});
