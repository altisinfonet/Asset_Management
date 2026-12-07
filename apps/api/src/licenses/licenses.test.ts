import { describe, expect, it } from 'vitest';
import { idsOnlyViolations } from '../ids/ids-only.js';
import { auditView, licenseDto, seatDto } from './dto.js';
import {
  DEFAULT_EXPIRY_ALERT_SETTINGS,
  dueLead,
  parseExpiryAlertSettings,
} from './expiry-alerts.js';
import { keyContext, seatsInUse } from './licenses.service.js';
import {
  expiryAlertSettingsSchema,
  licenseCreateSchema,
  licenseListSchema,
  licenseUpdateSchema,
  seatAssignSchema,
  seatUnassignSchema,
} from './schemas.js';

const ROW = {
  id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d91',
  tenant_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d92',
  company_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d93',
  created_at: new Date('2026-12-01T10:00:00Z'),
  updated_at: new Date('2026-12-01T10:00:00Z'),
  created_by: null,
  updated_by: null,
  archived_at: null,
  version: 1,
  name: 'Adobe Creative Cloud',
  category_id: null,
  category_kind: 'license',
  manufacturer_id: null,
  vendor_id: null,
  key_secret: new Uint8Array([1, 2, 3]),
  seats: 25,
  order_number: 'PO-1',
  purchase_date: new Date('2026-01-01T00:00:00Z'),
  purchase_cost_minor: 120000n,
  currency: 'INR',
  expiration_date: new Date('2027-03-31T00:00:00Z'),
  licensed_to: 'Design team',
  notes: null,
  expiry_sort: new Date('2027-03-31T00:00:00Z'),
  search_text: 'adobe creative cloud',
};

describe('licences: lead times (M5-LIC-03)', () => {
  it('picks the smallest lead time that covers the days left, once per band', () => {
    const leads = [60, 30, 7];
    expect(dueLead(leads, 61)).toBeNull();
    expect(dueLead(leads, 60)).toBe(60);
    expect(dueLead(leads, 31)).toBe(60);
    expect(dueLead(leads, 30)).toBe(30);
    expect(dueLead(leads, 25)).toBe(30);
    expect(dueLead(leads, 7)).toBe(7);
    expect(dueLead(leads, 0)).toBe(7);
    expect(dueLead(leads, -1)).toBeNull();
    expect(dueLead([], 3)).toBeNull();
    expect(dueLead([0], 0)).toBe(0);
  });

  it('reads the settings defensively and sorts the lead times', () => {
    expect(parseExpiryAlertSettings(undefined)).toEqual(DEFAULT_EXPIRY_ALERT_SETTINGS);
    expect(parseExpiryAlertSettings({ license_days: 'x' })).toEqual(DEFAULT_EXPIRY_ALERT_SETTINGS);
    expect(parseExpiryAlertSettings({ license_days: [7, 90], warranty_days: [] })).toEqual({
      license_days: [90, 7],
      warranty_days: [],
    });
  });

  it('refuses duplicate, negative, too many or too large lead times', () => {
    expect(expiryAlertSettingsSchema.safeParse({ license_days: [30, 30] }).success).toBe(false);
    expect(expiryAlertSettingsSchema.safeParse({ license_days: [-1] }).success).toBe(false);
    expect(expiryAlertSettingsSchema.safeParse({ license_days: [366] }).success).toBe(false);
    expect(expiryAlertSettingsSchema.safeParse({ warranty_days: [1, 2, 3, 4, 5, 6] }).success).toBe(
      false,
    );
    expect(expiryAlertSettingsSchema.safeParse({ other: [1] }).success).toBe(false);
  });

  it('the alert events are ids only', () => {
    expect(
      idsOnlyViolations({
        licenseId: ROW.id,
        expiresOn: '2027-03-31',
        leadDays: 30,
        daysLeft: 25,
        alertDate: '2027-03-06',
      }),
    ).toEqual([]);
  });
});

describe('licences: the key never leaves through a read (ED-66)', () => {
  it('the DTO and the audit view carry has_key, never the key or its ciphertext', () => {
    const dto = licenseDto(ROW, 3, '2026-12-07');
    expect(dto.has_key).toBe(true);
    expect(JSON.stringify(dto)).not.toMatch(/key_secret|"key"/);
    expect(Object.keys(auditView(dto))).not.toContain('key');
    expect(dto).toMatchObject({
      seats_used: 3,
      seats_available: 22,
      over_assigned: false,
      expired: false,
      purchase_cost: { amount_minor: 120000, currency: 'INR' },
    });
  });

  it('computes over-assignment and expiry', () => {
    const dto = licenseDto({ ...ROW, seats: 2, key_secret: null }, 3, '2027-04-01');
    expect(dto).toMatchObject({
      seats_available: 0,
      over_assigned: true,
      has_key: false,
      expired: true,
    });
  });

  it('binds the key to the organisation and the licence', () => {
    expect(keyContext('t1', 'l1')).toBe('license-key:t1:l1');
    expect(keyContext('t1', 'l1')).not.toBe(keyContext('t2', 'l1'));
  });
});

describe('licences: request schemas', () => {
  it('accepts a licence with a key and trims it; rejects an empty key and unknown members', () => {
    const ok = licenseCreateSchema.parse({ name: ' Office ', seats: 5, key: '  ABCD-1234 ' });
    expect(ok).toMatchObject({ name: 'Office', key: 'ABCD-1234' });
    expect(licenseCreateSchema.safeParse({ name: 'x', seats: 1, key: '   ' }).success).toBe(false);
    expect(licenseCreateSchema.safeParse({ name: 'x', seats: -1 }).success).toBe(false);
    expect(licenseCreateSchema.safeParse({ name: 'x', seats: 1, seats_used: 1 }).success).toBe(
      false,
    );
    expect(licenseUpdateSchema.parse({ key: null })).toEqual({ key: null });
  });

  it('a seat goes to exactly one holder', () => {
    expect(seatAssignSchema.safeParse({ person_id: ROW.id }).success).toBe(true);
    expect(seatAssignSchema.safeParse({ asset_id: ROW.id, note: 'x' }).success).toBe(true);
    expect(seatAssignSchema.safeParse({}).success).toBe(false);
    expect(seatAssignSchema.safeParse({ person_id: ROW.id, asset_id: ROW.id }).success).toBe(false);
    expect(seatUnassignSchema.parse(undefined)).toEqual({});
  });

  it('list filters', () => {
    const q = licenseListSchema.parse({
      expiring_within_days: '30',
      over_assigned: 'true',
      has_free_seats: 'false',
    });
    expect(q).toMatchObject({
      expiring_within_days: 30,
      over_assigned: true,
      has_free_seats: false,
      archived: 'exclude',
    });
    expect(licenseListSchema.safeParse({ expiring_within_days: '-1' }).success).toBe(false);
  });

  it('a seat DTO names its holder', () => {
    const base = {
      id: ROW.id,
      license_id: ROW.id,
      license_name: 'Office',
      person_id: null,
      asset_id: ROW.id,
      person_name: null,
      asset_tag: 'LAP-1',
      asset_name: 'Anna laptop',
      assigned_at: new Date('2026-12-01T00:00:00Z'),
      assigned_by: null,
      note: null,
      unassigned_at: null,
      unassigned_by: null,
      unassign_note: null,
    };
    expect(seatDto(base)).toMatchObject({ holder_name: 'LAP-1 Anna laptop', active: true });
  });
});

describe('licences: seat sentences (B.64)', () => {
  it('singular and plural', () => {
    expect(seatsInUse(1)).toBe('1 seat is in use');
    expect(seatsInUse(0)).toBe('0 seats are in use');
    expect(seatsInUse(6)).toBe('6 seats are in use');
  });
});
