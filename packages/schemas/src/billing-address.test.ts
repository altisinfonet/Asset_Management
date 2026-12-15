import { describe, expect, it } from 'vitest';
import {
  ADDRESS_FORMATS,
  EU_COUNTRIES,
  GST_STATES,
  TAX_ID_COUNTRIES,
  TAX_ID_TYPES,
  addressFormat,
  gstinValid,
  normaliseTaxId,
  postalCodeRequired,
  regionRequired,
  taxIdTypesFor,
} from './billing-address.js';
import { isCountryCode } from './countries.js';

describe('billing addresses for any country (0.8.0, ED-86)', () => {
  it('India keeps ED-85: GST states required, PIN code optional and not checked', () => {
    expect(addressFormat('IN').regions).toBe(GST_STATES);
    expect(regionRequired('IN')).toBe(true);
    expect(postalCodeRequired('IN')).toBe(false);
    expect(addressFormat('IN').postalLabel).toBe('pin_code');
  });

  it('every format example matches its own pattern; formats are for real countries', () => {
    for (const [country, format] of Object.entries(ADDRESS_FORMATS)) {
      expect(isCountryCode(country), country).toBe(true);
      if (format.postalPattern && format.postalExample) {
        expect(format.postalPattern.test(format.postalExample), country).toBe(true);
      }
    }
    expect(ADDRESS_FORMATS.US!.postalPattern!.test('95014-1234')).toBe(true);
    expect(ADDRESS_FORMATS.US!.postalPattern!.test('9501')).toBe(false);
    expect(ADDRESS_FORMATS.GB!.postalPattern!.test('sw1a 1aa')).toBe(true);
    expect(ADDRESS_FORMATS.CA!.postalPattern!.test('K1A0B1')).toBe(true);
    expect(ADDRESS_FORMATS.DE!.postalPattern!.test('1011')).toBe(false);
  });

  it('a region from a list only where a country uses one; free text elsewhere', () => {
    expect(regionRequired('US')).toBe(true);
    expect(Object.keys(addressFormat('US').regions!)).toHaveLength(56);
    expect(Object.keys(addressFormat('CA').regions!)).toHaveLength(13);
    expect(Object.keys(addressFormat('AU').regions!)).toHaveLength(8);
    expect(Object.keys(addressFormat('BR').regions!)).toHaveLength(27);
    expect(Object.keys(addressFormat('MX').regions!)).toHaveLength(32);
    expect(Object.keys(addressFormat('JP').regions!)).toHaveLength(47);
    expect(regionRequired('DE')).toBe(false);
    expect(regionRequired('KE')).toBe(false);
    expect(addressFormat('KE')).toEqual({ postalLabel: 'postal_code', regionLabel: 'region' });
  });

  it('tax ID kinds per country, `other` everywhere', () => {
    expect(taxIdTypesFor('IN')).toEqual(['in_gstin', 'other']);
    expect(taxIdTypesFor('DE')).toEqual(['eu_vat', 'other']);
    expect(taxIdTypesFor('GB')).toEqual(['gb_vat', 'other']);
    expect(taxIdTypesFor('US')).toEqual(['us_ein', 'other']);
    expect(taxIdTypesFor('KE')).toEqual(['other']);
    expect(EU_COUNTRIES).toHaveLength(27);
    expect(TAX_ID_TYPES).toHaveLength(12);
    for (const list of Object.values(TAX_ID_COUNTRIES))
      for (const c of list) expect(isCountryCode(c)).toBe(true);
  });

  it('checks and normalises the formats that are published', () => {
    const value = (type: Parameters<typeof normaliseTaxId>[0], raw: string, country: string) =>
      normaliseTaxId(type, raw, country);
    // GSTIN: the same check as ED-85 (the check character)
    expect(gstinValid('19AAACR5055K1Z4')).toBe(true);
    expect(value('in_gstin', '19aaacr5055k1z4', 'IN')).toEqual({ value: '19AAACR5055K1Z4' });
    expect(value('in_gstin', '19AAACR5055K1Z5', 'IN')).toEqual({ problem: 'format' });
    expect(value('in_gstin', '19AAACR5055K1Z4', 'US')).toEqual({ problem: 'country' });
    // EU VAT: the prefix is added or checked; Greece writes EL
    expect(value('eu_vat', '123456789', 'DE')).toEqual({ value: 'DE123456789' });
    expect(value('eu_vat', 'DE 123 456 789', 'DE')).toEqual({ value: 'DE123456789' });
    expect(value('eu_vat', 'DE12345678', 'DE')).toEqual({ problem: 'format' });
    expect(value('eu_vat', 'NL123456789B01', 'NL')).toEqual({ value: 'NL123456789B01' });
    expect(value('eu_vat', '094259216', 'GR')).toEqual({ value: 'EL094259216' });
    expect(value('eu_vat', 'FR40303265045', 'FR')).toEqual({ value: 'FR40303265045' });
    expect(value('eu_vat', 'ATU12345678', 'AT')).toEqual({ value: 'ATU12345678' });
    expect(value('eu_vat', 'DE123456789', 'GB')).toEqual({ problem: 'country' });
    // UK VAT
    expect(value('gb_vat', 'GB 123 4567 89', 'GB')).toEqual({ value: 'GB123456789' });
    expect(value('gb_vat', '12345678', 'GB')).toEqual({ problem: 'format' });
    // ABN: 51 824 753 556 is the ATO's own example
    expect(value('au_abn', '51 824 753 556', 'AU')).toEqual({ value: '51824753556' });
    expect(value('au_abn', '51 824 753 557', 'AU')).toEqual({ problem: 'format' });
    // the others
    expect(value('ca_gst_hst', '123456789 RT 0001', 'CA')).toEqual({ value: '123456789RT0001' });
    expect(value('ch_vat', 'CHE-123.456.789 MWST', 'CH')).toEqual({ value: 'CHE123456789MWST' });
    expect(value('ch_vat', 'CHE-123.456.789', 'LI')).toEqual({ value: 'CHE123456789' });
    expect(value('no_vat', '123456789', 'NO')).toEqual({ value: 'NO123456789MVA' });
    expect(value('no_vat', 'NO 123 456 789 MVA', 'NO')).toEqual({ value: 'NO123456789MVA' });
    expect(value('sg_gst', 'M2-1234567-K', 'SG')).toEqual({ value: 'M21234567K' });
    expect(value('ae_trn', '100123456700003', 'AE')).toEqual({ value: '100123456700003' });
    expect(value('ae_trn', '10012345670000', 'AE')).toEqual({ problem: 'format' });
    expect(value('sa_vat', '300000000000003', 'SA')).toEqual({ value: '300000000000003' });
    expect(value('sa_vat', '200000000000003', 'SA')).toEqual({ problem: 'format' });
    expect(value('us_ein', '12-3456789', 'US')).toEqual({ value: '12-3456789' });
    expect(value('us_ein', '123456789', 'US')).toEqual({ value: '12-3456789' });
    // other: any text, any script, 1-50 characters
    expect(value('other', '  KRA PIN P051234567Q ', 'KE')).toEqual({
      value: 'KRA PIN P051234567Q',
    });
    expect(value('other', '統一編號 12345678', 'TW')).toEqual({ value: '統一編號 12345678' });
    expect(value('other', '', 'KE')).toEqual({ problem: 'format' });
    expect(value('other', 'x'.repeat(51), 'KE')).toEqual({ problem: 'format' });
  });
});
