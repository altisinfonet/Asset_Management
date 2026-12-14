import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import {
  ApiProblem,
  type FieldError,
  type IfMatch,
  type ListSpec,
  type Page,
  assertIfMatch,
  listPage,
  nextTsIdCursor,
  problem,
  readTsIdCursor,
  tsText,
} from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type OutboxPublisher,
  type SecretBox,
} from '../ports/index.js';
import { RegistryBase, inUse, invalidRef, stalePrecondition } from '../registry/index.js';
import {
  Prisma,
  TenancyService,
  addDays,
  asBytes,
  assetInScope,
  isUniqueViolation,
  locationScopeSql,
  personInScope,
  sqlStateOf,
  tenantToday,
  type Tx,
} from '../tenancy/index.js';
import {
  SEAT_FROM,
  SEAT_SELECT,
  type LicenseDto,
  type SeatDto,
  type SeatRow,
  auditView,
  licenseDto,
  licenseIdsBySeats,
  seatDto,
  seatsUsedBy,
} from './dto.js';
import type {
  LicenseCreate,
  LicenseListQuery,
  LicenseUpdate,
  SeatAssignBody,
  SeatListQuery,
  SeatUnassignBody,
} from './schemas.js';
import { PlanEnforcement } from '../control-plane/index.js';

type LicenseRow = NonNullable<Awaited<ReturnType<Tx['license']['findUnique']>>>;

const SPEC: ListSpec = {
  sortable: {
    name: { kind: 'string' },
    expiration_date: { kind: 'date', column: 'expiry_sort' },
    seats: { kind: 'number' },
    created_at: { kind: 'date' },
  },
  defaultSort: 'name',
};

const dateOrNull = (v: string | null | undefined): Date | null =>
  v ? new Date(`${v}T00:00:00Z`) : null;

/** The SecretBox context of a licence key: bound to the organisation, the purpose and the licence (ED-66). */
export const keyContext = (tenantId: string, licenseId: string): string =>
  `license-key:${tenantId}:${licenseId}`;

/** 409 `no-free-seat`. */
export const noFreeSeat = (detail: string, extensions: Record<string, unknown> = {}): ApiProblem =>
  new ApiProblem({ code: 'no-free-seat', detail, extensions });

/** "1 seat is in use", "3 seats are in use". */
export const seatsInUse = (n: number): string =>
  n === 1 ? '1 seat is in use' : `${n} seats are in use`;

/** The holder of a seat, validated (422 with a pointer). */
interface Holder {
  type: 'person' | 'asset';
  id: string;
}

/**
 * Software licences (M5-LIC-01/02/04, ED-66): organisation-wide records with an envelope-encrypted key and seats
 * held by people or assets.
 *
 * The key is encrypted with the SecretBox (AES-256-GCM under a fresh data key wrapped by the master key; context
 * `license-key:<tenant>:<licence>`) before it reaches the database and is never part of a DTO, a list, an audit row,
 * an event or a log line: `has_key` says whether there is one, `reveal` decrypts it for `license:reveal` and writes
 * the sensitive-read audit row `license.key_revealed` in the same transaction.
 *
 * Seats: every assignment locks the licence row first (as the database trigger does again), so concurrent
 * assignments are serialised and can never hold more seats than the licence has (409 `no-free-seat`). Unassigning
 * closes the seat row (history kept); reassigning closes it and opens the new one in one transaction.
 */
@Injectable()
export class LicensesService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    private readonly plans: PlanEnforcement,
  ) {
    super(tenancy, audit, outbox);
  }

  // ------------------------------------------------------------------------------------ reads

  async list(auth: AuthContext, query: LicenseListQuery): Promise<Page<LicenseDto>> {
    return this.tx(auth, async (trx) => {
      const today = await tenantToday(trx);
      const archived =
        query.archived === 'only'
          ? { archived_at: { not: null } }
          : query.archived === 'include'
            ? {}
            : { archived_at: null };
      const over =
        query.over_assigned === undefined
          ? undefined
          : await licenseIdsBySeats(trx, 'over_assigned');
      const free =
        query.has_free_seats === undefined
          ? undefined
          : await licenseIdsBySeats(trx, 'has_free_seats');
      const day = (s: string) => new Date(`${s}T00:00:00Z`);
      const filter = {
        AND: [
          archived,
          query.q ? { search_text: { contains: query.q.toLowerCase() } } : {},
          query.category_id ? { category_id: query.category_id } : {},
          query.manufacturer_id ? { manufacturer_id: query.manufacturer_id } : {},
          query.vendor_id ? { vendor_id: query.vendor_id } : {},
          query.expiring_within_days === undefined
            ? {}
            : {
                expiration_date: {
                  gte: day(today),
                  lte: day(addDays(today, query.expiring_within_days)),
                },
              },
          query.expired === undefined
            ? {}
            : query.expired
              ? { expiration_date: { lt: day(today) } }
              : { OR: [{ expiration_date: null }, { expiration_date: { gte: day(today) } }] },
          over === undefined
            ? {}
            : query.over_assigned
              ? { id: { in: over } }
              : { NOT: { id: { in: over } } },
          free === undefined
            ? {}
            : query.has_free_seats
              ? { id: { in: free } }
              : { NOT: { id: { in: free } } },
        ],
      };
      const page = await listPage({
        query,
        spec: SPEC,
        filters: {
          archived: query.archived,
          q: query.q,
          category_id: query.category_id,
          manufacturer_id: query.manufacturer_id,
          vendor_id: query.vendor_id,
          expiring_within_days: query.expiring_within_days,
          expired: query.expired,
          over_assigned: query.over_assigned,
          has_free_seats: query.has_free_seats,
        },
        fetch: ({ take, orderBy, where }) =>
          trx.license.findMany({
            where: where ? { AND: [filter, where] } : filter,
            orderBy,
            take,
          }) as unknown as Promise<Array<LicenseRow & Record<string, unknown>>>,
        count: () => trx.license.count({ where: filter }),
      });
      const used = await seatsUsedBy(
        trx,
        page.data.map((r) => r.id),
      );
      return {
        data: page.data.map((r) => licenseDto(r, used.get(r.id) ?? 0, today)),
        page: page.page,
      };
    });
  }

  async get(auth: AuthContext, id: string): Promise<{ data: LicenseDto; version: number }> {
    return this.tx(auth, async (trx) => {
      const row = await trx.license.findUnique({ where: { id } });
      if (!row) throw problem.notFound('Licence not found.');
      const used = (await seatsUsedBy(trx, [id])).get(id) ?? 0;
      return { data: licenseDto(row, used, await tenantToday(trx)), version: row.version };
    });
  }

  /** `POST /v1/licenses/{id}/reveal-key`: the key in clear, audited as a sensitive read (never the key itself). */
  async revealKey(auth: AuthContext, id: string): Promise<{ key: string | null }> {
    return this.tx(auth, async (trx) => {
      const row = await trx.license.findUnique({
        where: { id },
        select: { id: true, key_secret: true, name: true },
      });
      if (!row) throw problem.notFound('Licence not found.');
      const key = row.key_secret
        ? Buffer.from(
            await this.secretBox.decrypt(
              new Uint8Array(row.key_secret),
              keyContext(auth.tenantId, id),
            ),
          ).toString('utf8')
        : null;
      await this.audit.write(trx, {
        action: 'license.key_revealed',
        entityType: 'license',
        entityId: id,
        meta: { sensitive_read: true, has_key: key !== null },
      });
      return { key };
    });
  }

  // ----------------------------------------------------------------------------------- writes

  async create(
    auth: AuthContext,
    body: LicenseCreate,
    meta?: Record<string, unknown>,
  ): Promise<{ data: LicenseDto; version: number }> {
    return this.tx(auth, async (trx) => {
      const errors: FieldError[] = [];
      await checkRefs(trx, body, errors);
      const companyId = body.company_id ?? (await defaultCompany(trx));
      if (!companyId) errors.push(invalidRef('/company_id', 'No company.'));
      if (errors.length > 0) throw problem.validation(errors);
      // M6-BILL-02 (ED-77): the plan's number of licence records (Free: 25)
      await this.plans.assertLicenseCapacity(trx, auth.tenantId, 1);

      const id = uuidv7();
      const row = await trx.license.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          company_id: companyId!,
          name: body.name,
          seats: body.seats,
          category_id: body.category_id ?? null,
          manufacturer_id: body.manufacturer_id ?? null,
          vendor_id: body.vendor_id ?? null,
          order_number: body.order_number ?? null,
          purchase_date: dateOrNull(body.purchase_date),
          purchase_cost_minor: body.purchase_cost ? BigInt(body.purchase_cost.amount_minor) : null,
          currency: body.purchase_cost?.currency ?? null,
          expiration_date: dateOrNull(body.expiration_date),
          licensed_to: body.licensed_to ?? null,
          notes: body.notes ?? null,
          key_secret: body.key ? await this.encryptKey(auth.tenantId, id, body.key) : null,
          created_by: auth.userId,
        },
      });
      const data = licenseDto(row, 0, await tenantToday(trx));
      await this.record(trx, {
        entity: 'license',
        verb: 'created',
        id,
        version: row.version,
        before: null,
        after: auditView(data),
        ...(meta ? { meta } : {}),
      });
      return { data, version: row.version };
    });
  }

  async update(
    auth: AuthContext,
    id: string,
    ifMatch: IfMatch,
    body: LicenseUpdate,
    meta?: Record<string, unknown>,
  ): Promise<{ data: LicenseDto; version: number }> {
    return this.tx(auth, async (trx) => {
      await this.lockLicense(trx, id);
      const row = await trx.license.findUnique({ where: { id } });
      if (!row || row.archived_at) throw problem.notFound('Licence not found.');
      assertIfMatch(ifMatch, row.version);

      const errors: FieldError[] = [];
      await checkRefs(
        trx,
        {
          ...(body.category_id !== undefined && body.category_id !== row.category_id
            ? { category_id: body.category_id }
            : {}),
          ...(body.manufacturer_id !== undefined && body.manufacturer_id !== row.manufacturer_id
            ? { manufacturer_id: body.manufacturer_id }
            : {}),
          ...(body.vendor_id !== undefined && body.vendor_id !== row.vendor_id
            ? { vendor_id: body.vendor_id }
            : {}),
          ...(body.company_id !== undefined && body.company_id !== row.company_id
            ? { company_id: body.company_id }
            : {}),
        },
        errors,
      );
      if (errors.length > 0) throw problem.validation(errors);

      const changes: Record<string, unknown> = {};
      for (const key of [
        'name',
        'seats',
        'category_id',
        'manufacturer_id',
        'vendor_id',
        'company_id',
        'order_number',
        'licensed_to',
        'notes',
      ] as const) {
        const value = body[key];
        if (value !== undefined && value !== row[key]) changes[key] = value;
      }
      for (const key of ['purchase_date', 'expiration_date'] as const) {
        const value = body[key];
        if (value !== undefined && value !== (row[key]?.toISOString().slice(0, 10) ?? null)) {
          changes[key] = dateOrNull(value);
        }
      }
      if (body.purchase_cost !== undefined) {
        const minor = body.purchase_cost ? BigInt(body.purchase_cost.amount_minor) : null;
        const currency = body.purchase_cost?.currency ?? null;
        if (minor !== row.purchase_cost_minor || currency !== row.currency) {
          changes.purchase_cost_minor = minor;
          changes.currency = currency;
        }
      }
      let keyChanged = false;
      if (body.key !== undefined) {
        if (body.key === null) {
          if (row.key_secret !== null) {
            changes.key_secret = null;
            keyChanged = true;
          }
        } else {
          // a new ciphertext every time (fresh data key): whether the key is "the same" is not checked
          changes.key_secret = await this.encryptKey(auth.tenantId, id, body.key);
          keyChanged = true;
        }
      }

      const used = (await seatsUsedBy(trx, [id])).get(id) ?? 0;
      if (Object.keys(changes).length === 0) {
        return { data: licenseDto(row, used, await tenantToday(trx)), version: row.version };
      }
      const result = await trx.license.updateMany({
        where: { id, version: row.version },
        data: { ...changes, updated_by: auth.userId },
      });
      if (result.count === 0) {
        return stalePrecondition(() => trx.license.findUnique({ where: { id } }), 'Licence');
      }
      const updated = (await trx.license.findUnique({ where: { id } }))!;
      const today = await tenantToday(trx);
      const data = licenseDto(updated, used, today);
      await this.record(trx, {
        entity: 'license',
        verb: 'updated',
        id,
        version: updated.version,
        before: auditView(licenseDto(row, used, today)),
        after: auditView(data),
        meta: {
          ...(meta ?? {}),
          ...(keyChanged ? { key_changed: true } : {}),
          ...(used > updated.seats ? { over_assigned: true } : {}),
        },
      });
      return { data, version: updated.version };
    });
  }

  async archive(auth: AuthContext, id: string, ifMatch: IfMatch): Promise<void> {
    await this.tx(auth, async (trx) => {
      await this.lockLicense(trx, id);
      const row = await trx.license.findUnique({ where: { id } });
      if (!row || row.archived_at) throw problem.notFound('Licence not found.');
      assertIfMatch(ifMatch, row.version);
      const used = (await seatsUsedBy(trx, [id])).get(id) ?? 0;
      if (used > 0) throw inUse('Licence', { seats_in_use: used });
      const result = await trx.license.updateMany({
        where: { id, version: row.version },
        data: { archived_at: new Date(), updated_by: auth.userId },
      });
      if (result.count === 0) {
        return stalePrecondition(() => trx.license.findUnique({ where: { id } }), 'Licence');
      }
      const updated = (await trx.license.findUnique({ where: { id } }))!;
      const today = await tenantToday(trx);
      await this.record(trx, {
        entity: 'license',
        verb: 'archived',
        id,
        version: updated.version,
        before: auditView(licenseDto(row, 0, today)),
        after: auditView(licenseDto(updated, 0, today)),
      });
    });
  }

  // =========================================================================================
  // Seats

  async seats(auth: AuthContext, id: string, query: SeatListQuery): Promise<Page<SeatDto>> {
    return this.tx(auth, async (trx) => {
      const exists = await trx.license.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw problem.notFound('Licence not found.');
      return this.seatPage(trx, Prisma.sql`s.license_id = ${id}::uuid`, query, { license: id });
    });
  }

  async personSeats(auth: AuthContext, personId: string, query: SeatListQuery) {
    return this.tx(auth, async (trx) => {
      const person = (await personInScope(trx, personId))
        ? await trx.person.findUnique({ where: { id: personId }, select: { id: true } })
        : null;
      if (!person) throw problem.notFound('Person not found.');
      return this.seatPage(trx, Prisma.sql`s.person_id = ${personId}::uuid`, query, {
        person: personId,
      });
    });
  }

  async assetSeats(auth: AuthContext, assetId: string, query: SeatListQuery) {
    return this.tx(auth, async (trx) => {
      const asset = (await assetInScope(trx, assetId))
        ? await trx.asset.findUnique({ where: { id: assetId }, select: { id: true } })
        : null;
      if (!asset) throw problem.notFound('Asset not found.');
      return this.seatPage(trx, Prisma.sql`s.asset_id = ${assetId}::uuid`, query, {
        asset: assetId,
      });
    });
  }

  /** `POST /v1/licenses/{id}/seats`. */
  async assign(
    auth: AuthContext,
    id: string,
    body: SeatAssignBody,
    meta?: Record<string, unknown>,
  ): Promise<SeatDto> {
    try {
      return await this.tx(auth, async (trx) => {
        const lic = await this.lockLicense(trx, id);
        if (lic.archived_at) {
          throw problem.conflict('The licence is archived: no seat can be assigned.');
        }
        const holder = await this.resolveHolder(trx, body);
        await this.assertNotHolding(trx, lic.id, holder);
        await this.assertFree(trx, lic);
        const seatId = await this.openSeat(trx, auth, id, holder, body.note ?? null);
        await this.recordSeat(trx, lic, 'seat_assigned', seatId, holder, body.note, meta);
        return (await this.loadSeat(trx, seatId))!;
      });
    } catch (err) {
      throw translate(err);
    }
  }

  /** `POST /v1/licenses/{id}/seats/{seatId}/unassign`. */
  async unassign(
    auth: AuthContext,
    id: string,
    seatId: string,
    body: SeatUnassignBody,
  ): Promise<SeatDto> {
    return this.tx(auth, async (trx) => {
      const lic = await this.lockLicense(trx, id);
      await this.closeSeat(trx, auth, lic, seatId, body.note);
      return (await this.loadSeat(trx, seatId))!;
    });
  }

  /** `POST /v1/licenses/{id}/seats/{seatId}/reassign`: frees the seat and opens one for the new holder. */
  async reassign(
    auth: AuthContext,
    id: string,
    seatId: string,
    body: SeatAssignBody,
  ): Promise<SeatDto> {
    try {
      return await this.tx(auth, async (trx) => {
        const lic = await this.lockLicense(trx, id);
        if (lic.archived_at) {
          throw problem.conflict('The licence is archived: no seat can be assigned.');
        }
        const holder = await this.resolveHolder(trx, body);
        await this.closeSeat(trx, auth, lic, seatId, body.note, { reassigned: true });
        await this.assertNotHolding(trx, lic.id, holder);
        await this.assertFree(trx, lic);
        const newId = await this.openSeat(trx, auth, id, holder, body.note ?? null);
        await this.recordSeat(trx, lic, 'seat_assigned', newId, holder, body.note, {
          reassigned_from: seatId,
        });
        return (await this.loadSeat(trx, newId))!;
      });
    } catch (err) {
      throw translate(err);
    }
  }

  // ------------------------------------------------------------------------------------ helpers

  private async encryptKey(
    tenantId: string,
    id: string,
    key: string,
  ): Promise<Uint8Array<ArrayBuffer>> {
    return asBytes(
      await this.secretBox.encrypt(Buffer.from(key, 'utf8'), keyContext(tenantId, id)),
    );
  }

  /** Locks the licence row (404 when missing): the serialisation point of every seat change. */
  private async lockLicense(
    trx: Tx,
    id: string,
  ): Promise<{
    id: string;
    name: string;
    seats: number;
    archived_at: Date | null;
    version: number;
  }> {
    const [row] = await trx.$queryRaw<
      Array<{ id: string; name: string; seats: number; archived_at: Date | null; version: number }>
    >`select id, name, seats, archived_at, version from app.license where id = ${id}::uuid for update`;
    if (!row) throw problem.notFound('Licence not found.');
    return row;
  }

  private async assertNotHolding(trx: Tx, licenseId: string, holder: Holder): Promise<void> {
    const held = await trx.license_seat.count({
      where: {
        license_id: licenseId,
        unassigned_at: null,
        ...(holder.type === 'person' ? { person_id: holder.id } : { asset_id: holder.id }),
      },
    });
    if (held > 0) {
      throw problem.conflict(`This ${holder.type} already holds a seat of this licence.`);
    }
  }

  private async assertFree(trx: Tx, lic: { id: string; seats: number }): Promise<void> {
    const used = (await seatsUsedBy(trx, [lic.id])).get(lic.id) ?? 0;
    if (used >= lic.seats) {
      throw noFreeSeat(
        used > lic.seats
          ? `The licence is over-assigned: ${seatsInUse(used)} and it has only ${lic.seats}. Free a seat first.`
          : lic.seats === 0
            ? 'The licence has no seats.'
            : lic.seats === 1
              ? 'The only seat of the licence is in use.'
              : `All ${lic.seats} seats of the licence are in use.`,
        { seats: lic.seats, seats_used: used },
      );
    }
  }

  private async openSeat(
    trx: Tx,
    auth: AuthContext,
    licenseId: string,
    holder: Holder,
    note: string | null,
  ): Promise<string> {
    const seatId = uuidv7();
    await trx.license_seat.create({
      data: {
        id: seatId,
        tenant_id: auth.tenantId,
        license_id: licenseId,
        person_id: holder.type === 'person' ? holder.id : null,
        asset_id: holder.type === 'asset' ? holder.id : null,
        assigned_by: auth.userId,
        note,
        created_by: auth.userId,
      },
    });
    return seatId;
  }

  private async closeSeat(
    trx: Tx,
    auth: AuthContext,
    lic: { id: string; name: string; version: number },
    seatId: string,
    note: string | undefined,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const seat = await trx.license_seat.findUnique({ where: { id: seatId } });
    if (!seat || seat.license_id !== lic.id) throw problem.notFound('Seat not found.');
    if (seat.unassigned_at) throw problem.conflict('This seat was already freed.');
    const closed = await trx.license_seat.updateMany({
      where: { id: seatId, unassigned_at: null },
      data: {
        unassigned_at: new Date(),
        unassigned_by: auth.userId,
        unassign_note: note ?? null,
        updated_by: auth.userId,
      },
    });
    if (closed.count === 0) throw problem.conflict('This seat was freed by another request.');
    const holder: Holder = seat.person_id
      ? { type: 'person', id: seat.person_id }
      : { type: 'asset', id: seat.asset_id! };
    await this.recordSeat(trx, lic, 'seat_unassigned', seatId, holder, note, extra);
  }

  private async recordSeat(
    trx: Tx,
    lic: { id: string; version: number },
    verb: 'seat_assigned' | 'seat_unassigned',
    seatId: string,
    holder: Holder,
    note: string | undefined,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    const used = (await seatsUsedBy(trx, [lic.id])).get(lic.id) ?? 0;
    await this.record(trx, {
      entity: 'license',
      verb,
      id: lic.id,
      version: lic.version,
      meta: {
        seat_id: seatId,
        holder_type: holder.type,
        holder_id: holder.id,
        seats_used: used,
        ...(note ? { note } : {}),
        ...(meta ?? {}),
      },
      refs: { seatId, [`${holder.type}Id`]: holder.id },
    });
  }

  private async resolveHolder(trx: Tx, body: SeatAssignBody): Promise<Holder> {
    if (body.person_id) {
      const person = (await personInScope(trx, body.person_id))
        ? await trx.person.findUnique({ where: { id: body.person_id } })
        : null;
      if (!person || person.archived_at) {
        throw problem.validation([invalidRef('/person_id', 'No such person.')]);
      }
      if (person.status !== 'active') {
        throw problem.validation([
          {
            pointer: '/person_id',
            message: 'inactive people cannot be given a licence seat',
            code: 'inactive',
          },
        ]);
      }
      return { type: 'person', id: person.id };
    }
    const asset = (await assetInScope(trx, body.asset_id!))
      ? await trx.asset.findUnique({
          where: { id: body.asset_id! },
          select: { id: true, archived_at: true },
        })
      : null;
    if (!asset || asset.archived_at) {
      throw problem.validation([invalidRef('/asset_id', 'No such asset.')]);
    }
    return { type: 'asset', id: asset.id };
  }

  private async loadSeat(trx: Tx, seatId: string): Promise<SeatDto | null> {
    const [row] = await trx.$queryRaw<SeatRow[]>`
      select ${SEAT_SELECT} ${SEAT_FROM} where s.id = ${seatId}::uuid`;
    return row ? seatDto(row) : null;
  }

  private async seatPage(
    trx: Tx,
    where: Prisma.Sql,
    query: SeatListQuery,
    binding: Record<string, string>,
  ): Promise<Page<SeatDto>> {
    const cursor = readTsIdCursor(query.cursor, { ...binding, state: query.state });
    const state =
      query.state === 'active'
        ? Prisma.sql`and s.unassigned_at is null`
        : query.state === 'released'
          ? Prisma.sql`and s.unassigned_at is not null`
          : Prisma.empty;
    // M2-LOC-03 (ED-26, ED-66): a location-scoped reader sees only the seats held by people and assets in scope
    const inScope = Prisma.sql`and (s.person_id is null or ${locationScopeSql(Prisma.sql`p.location_id`)})
      and (s.asset_id is null or ${locationScopeSql(Prisma.sql`a.location_id`)})`;
    const after = cursor.after
      ? Prisma.sql`and (s.assigned_at, s.id) < (${cursor.after.ts}::timestamptz, ${cursor.after.id}::uuid)`
      : Prisma.empty;
    const rows = await trx.$queryRaw<Array<SeatRow & { k0: string; k1: string }>>`
      select ${SEAT_SELECT}, ${Prisma.raw(tsText('s.assigned_at'))} as k0, s.id::text as k1
        ${SEAT_FROM}
       where ${where} ${state} ${inScope} ${after}
       order by s.assigned_at desc, s.id desc
       limit ${query.limit + 1}`;
    const hasMore = rows.length > query.limit;
    const data = hasMore ? rows.slice(0, query.limit) : rows;
    const last = data.at(-1);
    const page: Page<SeatDto>['page'] = {
      next_cursor: hasMore && last ? nextTsIdCursor(cursor.binding, last) : null,
      has_more: hasMore,
    };
    if (query.include_total) {
      const [count] = await trx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n ${SEAT_FROM} where ${where} ${state} ${inScope}`;
      page.total = count?.n ?? 0;
    }
    return { data: data.map(seatDto), page };
  }
}

/** The references of a licence body, checked against the caller's organisation (422 at the field). */
async function checkRefs(
  trx: Tx,
  refs: {
    category_id?: string | null | undefined;
    manufacturer_id?: string | null | undefined;
    vendor_id?: string | null | undefined;
    company_id?: string | undefined;
  },
  errors: FieldError[],
): Promise<void> {
  if (refs.category_id) {
    const category = await trx.category.findUnique({ where: { id: refs.category_id } });
    if (!category || category.archived_at) {
      errors.push(invalidRef('/category_id', 'No such category.'));
    } else if (category.kind !== 'license') {
      errors.push({
        pointer: '/category_id',
        message: 'must be a category of kind "license"',
        code: 'wrong-kind',
      });
    }
  }
  if (refs.manufacturer_id) {
    const row = await trx.manufacturer.findUnique({ where: { id: refs.manufacturer_id } });
    if (!row || row.archived_at)
      errors.push(invalidRef('/manufacturer_id', 'No such manufacturer.'));
  }
  if (refs.vendor_id) {
    const row = await trx.vendor.findUnique({ where: { id: refs.vendor_id } });
    if (!row || row.archived_at) errors.push(invalidRef('/vendor_id', 'No such vendor.'));
  }
  if (refs.company_id) {
    const row = await trx.company.findUnique({ where: { id: refs.company_id } });
    if (!row) errors.push(invalidRef('/company_id', 'No such company.'));
  }
}

async function defaultCompany(trx: Tx): Promise<string | null> {
  const company = await trx.company.findFirst({ where: { is_default: true } });
  return company?.id ?? null;
}

/** The database's refusals (seat trigger, one seat per holder) as the contract's problems. */
function translate(err: unknown): unknown {
  const message = err instanceof Error ? err.message : String(err);
  if (sqlStateOf(err) === '23514' && /no free licence seat/i.test(message)) {
    return noFreeSeat('Every seat of the licence is in use.');
  }
  if (sqlStateOf(err) === '23514' && /licence is archived/i.test(message)) {
    return problem.conflict('The licence is archived: no seat can be assigned.');
  }
  if (isUniqueViolation(err) && /license_seat_(person|asset)_uq/.test(message)) {
    return problem.conflict('This person or asset already holds a seat of this licence.');
  }
  if (isUniqueViolation(err)) {
    return problem.conflict('This person or asset already holds a seat of this licence.');
  }
  return err;
}
