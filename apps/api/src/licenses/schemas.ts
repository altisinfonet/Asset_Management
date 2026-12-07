import { z } from 'zod';
import { listQuerySchema } from '../platform/index.js';

/**
 * Request schemas of the licence endpoints (openapi `LicenseCreate`, `LicenseUpdate`,
 * `LicenseSeatAssignRequest`, `LicenseSeatUnassignRequest`, `ExpiryAlertSettingsUpdate`; M5-LIC, ED-66).
 * Bodies are strict; update schemas carry no defaults (RFC 7396 merge semantics).
 */

const str = () =>
  z.string().refine((v) => !v.includes('\u0000'), 'must not contain NUL characters');
const trimmed = (min: number, max: number) => str().trim().min(min).max(max);
const nullableText = (max: number) => str().trim().max(max).nullable();
export const uuidParam = z.uuid();

const isoDate = z.iso
  .date()
  .refine((v) => new Date(`${v}T00:00:00Z`).getUTCFullYear() >= 1, 'year must be 1 or later');

const money = z.strictObject({
  amount_minor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  currency: str().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code such as USD'),
});

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

/** The key as typed: surrounding spaces are not part of it; an empty key is no key. */
const licenseKey = str().trim().min(1).max(4000);

const writable = {
  name: trimmed(1, 200),
  category_id: z.uuid().nullable(),
  manufacturer_id: z.uuid().nullable(),
  vendor_id: z.uuid().nullable(),
  company_id: z.uuid(),
  seats: z.number().int().min(0).max(1_000_000),
  order_number: nullableText(100),
  purchase_date: isoDate.nullable(),
  purchase_cost: money.nullable(),
  expiration_date: isoDate.nullable(),
  licensed_to: nullableText(200),
  notes: nullableText(10_000),
  key: licenseKey.nullable(),
};

export const licenseCreateSchema = z.strictObject({
  name: writable.name,
  seats: writable.seats,
  category_id: writable.category_id.optional(),
  manufacturer_id: writable.manufacturer_id.optional(),
  vendor_id: writable.vendor_id.optional(),
  company_id: writable.company_id.optional(),
  order_number: writable.order_number.optional(),
  purchase_date: writable.purchase_date.optional(),
  purchase_cost: writable.purchase_cost.optional(),
  expiration_date: writable.expiration_date.optional(),
  licensed_to: writable.licensed_to.optional(),
  notes: writable.notes.optional(),
  key: writable.key.optional(),
});
export type LicenseCreate = z.output<typeof licenseCreateSchema>;

export const licenseUpdateSchema = z.strictObject({
  name: writable.name.optional(),
  seats: writable.seats.optional(),
  category_id: writable.category_id.optional(),
  manufacturer_id: writable.manufacturer_id.optional(),
  vendor_id: writable.vendor_id.optional(),
  company_id: writable.company_id.optional(),
  order_number: writable.order_number.optional(),
  purchase_date: writable.purchase_date.optional(),
  purchase_cost: writable.purchase_cost.optional(),
  expiration_date: writable.expiration_date.optional(),
  licensed_to: writable.licensed_to.optional(),
  notes: writable.notes.optional(),
  key: writable.key.optional(),
});
export type LicenseUpdate = z.output<typeof licenseUpdateSchema>;

export const licenseListSchema = listQuerySchema.extend({
  q: str().min(1).max(200).optional(),
  archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
  category_id: z.uuid().optional(),
  manufacturer_id: z.uuid().optional(),
  vendor_id: z.uuid().optional(),
  expiring_within_days: z.coerce.number().int().min(0).max(3650).optional(),
  expired: bool.optional(),
  over_assigned: bool.optional(),
  has_free_seats: bool.optional(),
});
export type LicenseListQuery = z.output<typeof licenseListSchema>;

export const SEAT_STATES = ['active', 'released', 'all'] as const;
export const seatListSchema = listQuerySchema.extend({
  state: z.enum(SEAT_STATES).default('active'),
});
export type SeatListQuery = z.output<typeof seatListSchema>;

export const seatAssignSchema = z
  .strictObject({
    person_id: z.uuid().optional(),
    asset_id: z.uuid().optional(),
    note: str().trim().max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    const given = (['person_id', 'asset_id'] as const).filter((k) => value[k] !== undefined);
    if (given.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: [given[0] ?? 'person_id'],
        message:
          given.length === 0
            ? 'exactly one of person_id and asset_id is required'
            : 'send only one of person_id and asset_id',
      });
    }
  });
export type SeatAssignBody = z.output<typeof seatAssignSchema>;

export const seatUnassignSchema = z
  .strictObject({ note: str().trim().max(2000).optional() })
  .optional()
  .transform((v) => v ?? {});
export type SeatUnassignBody = z.output<typeof seatUnassignSchema>;

const leadDays = z
  .array(z.number().int().min(0).max(365))
  .max(5)
  .refine((v) => new Set(v).size === v.length, 'lead times must be different');

export const expiryAlertSettingsSchema = z.strictObject({
  license_days: leadDays.optional(),
  warranty_days: leadDays.optional(),
});
export type ExpiryAlertSettingsInput = z.output<typeof expiryAlertSettingsSchema>;
