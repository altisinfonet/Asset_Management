import type { Tx } from '../tenancy/index.js';
import { Prisma } from '../tenancy/index.js';

type LicenseRow = NonNullable<Awaited<ReturnType<Tx['license']['findUnique']>>>;

const day = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

const money = (minor: bigint | null, currency: string | null) =>
  minor === null || currency === null ? null : { amount_minor: Number(minor), currency };

/** Today's date (UTC), `YYYY-MM-DD`: the organisation's day (ED-21: no tenant time zone yet). */
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);

/**
 * Schema `License`. `used` is the number of seats held now, computed per request. The key is NEVER part of the
 * DTO: only `has_key` (the key leaves the database only through the audited reveal).
 */
export function licenseDto(r: LicenseRow, used: number, today: string = todayUtc()) {
  const expiration = day(r.expiration_date);
  return {
    id: r.id,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
    archived_at: r.archived_at ? r.archived_at.toISOString() : null,
    name: r.name,
    category_id: r.category_id,
    manufacturer_id: r.manufacturer_id,
    vendor_id: r.vendor_id,
    company_id: r.company_id,
    seats: r.seats,
    order_number: r.order_number,
    purchase_date: day(r.purchase_date),
    purchase_cost: money(r.purchase_cost_minor, r.currency),
    expiration_date: expiration,
    licensed_to: r.licensed_to,
    notes: r.notes,
    seats_used: used,
    seats_available: Math.max(0, r.seats - used),
    over_assigned: used > r.seats,
    has_key: r.key_secret !== null,
    expired: expiration !== null && expiration < today,
  };
}
export type LicenseDto = ReturnType<typeof licenseDto>;

/** What the audit records of a licence: every field but the key (whether there is one, never what it is). */
export function auditView(d: LicenseDto): Record<string, unknown> {
  const {
    seats_used: _u,
    seats_available: _a,
    over_assigned: _o,
    expired: _e,
    created_at: _c,
    updated_at: _up,
    ...rest
  } = d;
  return rest;
}

/** Seats held now, per licence. */
export async function seatsUsedBy(trx: Tx, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await trx.$queryRaw<Array<{ license_id: string; n: number }>>`
    select s.license_id, count(*)::int as n
      from app.license_seat s
     where s.license_id = any(${[...ids]}::uuid[]) and s.unassigned_at is null
     group by s.license_id`;
  return new Map(rows.map((r) => [r.license_id, r.n]));
}

/** Ids of the live licences that are over-assigned (true) or that have a free seat (false: `seats > used`). */
export async function licenseIdsBySeats(
  trx: Tx,
  which: 'over_assigned' | 'has_free_seats',
): Promise<string[]> {
  const cmp =
    which === 'over_assigned'
      ? Prisma.sql`coalesce(u.n, 0) > l.seats`
      : Prisma.sql`coalesce(u.n, 0) < l.seats`;
  const rows = await trx.$queryRaw<Array<{ id: string }>>`
    select l.id
      from app.license l
      left join (select s.license_id, count(*)::int as n
                   from app.license_seat s
                  where s.unassigned_at is null
                  group by s.license_id) u on u.license_id = l.id
     where ${cmp}`;
  return rows.map((r) => r.id);
}

/** A seat row as the seat lists read it (holder and licence names joined). */
export interface SeatRow {
  id: string;
  license_id: string;
  license_name: string;
  person_id: string | null;
  asset_id: string | null;
  person_name: string | null;
  asset_tag: string | null;
  asset_name: string | null;
  assigned_at: Date;
  assigned_by: string | null;
  note: string | null;
  unassigned_at: Date | null;
  unassigned_by: string | null;
  unassign_note: string | null;
}

/** Schema `LicenseSeat`. */
export function seatDto(r: SeatRow) {
  const holder = r.person_id
    ? (r.person_name ?? 'Unknown person')
    : r.asset_name
      ? `${r.asset_tag ?? ''} ${r.asset_name}`.trim()
      : (r.asset_tag ?? 'Unknown asset');
  return {
    id: r.id,
    license_id: r.license_id,
    person_id: r.person_id,
    asset_id: r.asset_id,
    holder_name: holder,
    license_name: r.license_name,
    active: r.unassigned_at === null,
    assigned_at: r.assigned_at.toISOString(),
    assigned_by: r.assigned_by,
    note: r.note,
    unassigned_at: r.unassigned_at ? r.unassigned_at.toISOString() : null,
    unassigned_by: r.unassigned_by,
    unassign_note: r.unassign_note,
  };
}
export type SeatDto = ReturnType<typeof seatDto>;

/** The select list of a seat row (aliases of {@link SeatRow}); `s` is the seat, joined to its licence and holder. */
export const SEAT_SELECT = Prisma.sql`
  s.id, s.license_id, l.name as license_name, s.person_id, s.asset_id,
  p.display_name as person_name, a.asset_tag, a.name as asset_name,
  s.assigned_at, s.assigned_by, s.note, s.unassigned_at, s.unassigned_by, s.unassign_note`;
export const SEAT_FROM = Prisma.sql`
  from app.license_seat s
  join app.license l on l.tenant_id = s.tenant_id and l.id = s.license_id
  left join app.person p on p.tenant_id = s.tenant_id and p.id = s.person_id
  left join app.asset a on a.tenant_id = s.tenant_id and a.id = s.asset_id`;
