import { uuidv7 } from '../ids/uuidv7.js';
import { tenantObjectKeys } from '../retention/tenant-purge.js';
import { Prisma, type TenancyService, type Tx } from '../tenancy/index.js';

/** The organisation of a slug in the directory, whatever its status. */
export async function findTenantBySlug(
  tenancy: TenancyService,
  slug: string,
): Promise<{ tenantId: string; status: string } | null> {
  const row = await tenancy.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({ where: { slug }, select: { tenant_id: true, status: true } }),
  );
  return row ? { tenantId: row.tenant_id, status: row.status } : null;
}

/** `app.tenant.settings`, read in the organisation's tenant transaction (where the demo marks are). */
export async function tenantSettings(tenancy: TenancyService, tenantId: string): Promise<unknown> {
  return tenancy.withTenantTx({ tenantId }, async (trx) => {
    const tenant = await trx.tenant.findUnique({
      where: { id: tenantId },
      select: { settings: true },
    });
    return tenant?.settings;
  });
}

/** What the reset of a demo organisation keeps and deletes. */
export interface DemoWipePlan {
  /** Tables of schema `app` whose rows are kept; every other table with a `tenant_id` is emptied. */
  keepTables: ReadonlySet<string>;
  /** Tables of schema `identity` whose rows of the organisation are all deleted. */
  identityTables: readonly string[];
  /** The one login kept: every other user goes, with its rows of the two user-scoped lists. */
  keepUserId?: string | null;
  /** Kept tables of `app`, with the column naming the user: only the kept user's rows stay. */
  userScopedApp?: ReadonlyArray<readonly [table: string, column: string]>;
  /** Tables of `identity` (with `user_id`): only the kept user's rows stay. */
  userScopedIdentity?: readonly string[];
  /**
   * Rows that hang off a row of a user-scoped table rather than naming the user: `table.column` points at
   * `parent.id`, and the row goes when the parent's `parentUserColumn` is not the kept user (the parent's own delete
   * is in `userScopedApp`). Names are `schema.table` of `app` or `identity`.
   */
  userScopedVia?: ReadonlyArray<{
    table: string;
    column: string;
    parent: string;
    parentUserColumn: string;
  }>;
  /** Deletes the roles that are not built in, with their assignments. */
  dropNonBuiltinRoles?: boolean;
  /** Deletes the role assignments scoped to a company or a location (their targets are written again). */
  locationScopedAssignments?: boolean;
}

const ident = (name: string): Prisma.Sql => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected relation name ${name}`);
  return Prisma.raw(`"${name}"`);
};

/** `app.x` or `identity.x`, validated and quoted. */
const qualified = (name: string): Prisma.Sql => {
  const [schema, table, ...more] = name.split('.');
  if (more.length > 0 || (schema !== 'app' && schema !== 'identity') || !table) {
    throw new Error(`unexpected relation name ${name}`);
  }
  return Prisma.sql`${Prisma.raw(schema)}.${ident(table)}`;
};

/** Every stored file of the organisation, read as the retention role under its own RLS context. */
export async function tenantObjectKeysOf(
  retention: TenancyService,
  tenantId: string,
): Promise<string[]> {
  return retention.withTenantTx({ tenantId }, (trx) => tenantObjectKeys(trx));
}

/**
 * The wipe of a demo organisation, as the retention role (ED-62) under the organisation's own RLS context: ONE
 * statement of writable CTEs, so the foreign keys are checked when all of it is done and a failure deletes nothing.
 * Returns the rows deleted per `schema.table`.
 */
export async function wipeDemoTenant(
  retention: TenancyService,
  tenantId: string,
  plan: DemoWipePlan,
): Promise<Record<string, number>> {
  return retention.withTenantTx(
    { tenantId },
    async (trx) => {
      const tables = await trx.$queryRaw<Array<{ name: string }>>`
        select c.relname as name from pg_class c
         where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
           and exists (select 1 from pg_attribute a
                        where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
         order by c.relname`;
      const labels: string[] = [];
      const parts: Prisma.Sql[] = [];
      const add = (label: string, part: Prisma.Sql) => {
        labels.push(label);
        parts.push(part);
      };
      for (const t of tables) {
        if (plan.keepTables.has(t.name)) continue;
        add(
          `app.${t.name}`,
          Prisma.sql`delete from app.${ident(t.name)} where tenant_id = ${tenantId}::uuid returning 1`,
        );
      }
      if (plan.locationScopedAssignments) {
        add(
          'app.role_assignment',
          Prisma.sql`delete from app.role_assignment where tenant_id = ${tenantId}::uuid and scope_type <> 'tenant' returning 1`,
        );
      }
      const keep = plan.keepUserId;
      if (keep) {
        add(
          'app.user_account',
          Prisma.sql`delete from app.user_account where tenant_id = ${tenantId}::uuid and id <> ${keep}::uuid returning 1`,
        );
        for (const [table, column] of plan.userScopedApp ?? []) {
          add(
            `app.${table}`,
            Prisma.sql`delete from app.${ident(table)} where tenant_id = ${tenantId}::uuid and ${ident(column)} <> ${keep}::uuid returning 1`,
          );
        }
        for (const via of plan.userScopedVia ?? []) {
          add(
            via.table,
            Prisma.sql`delete from ${qualified(via.table)} where tenant_id = ${tenantId}::uuid and ${ident(via.column)} in
              (select id from ${qualified(via.parent)} where tenant_id = ${tenantId}::uuid
                  and ${ident(via.parentUserColumn)} <> ${keep}::uuid) returning 1`,
          );
        }
        for (const name of plan.userScopedIdentity ?? []) {
          add(
            `identity.${name}`,
            Prisma.sql`delete from identity.${ident(name)} where tenant_id = ${tenantId}::uuid and user_id <> ${keep}::uuid returning 1`,
          );
        }
      }
      if (plan.dropNonBuiltinRoles) {
        add(
          'app.role_assignment',
          Prisma.sql`delete from app.role_assignment where tenant_id = ${tenantId}::uuid and role_id in
            (select id from app.role where tenant_id = ${tenantId}::uuid and is_builtin is not true) returning 1`,
        );
        add(
          'app.role',
          Prisma.sql`delete from app.role where tenant_id = ${tenantId}::uuid and is_builtin is not true returning 1`,
        );
      }
      for (const name of plan.identityTables) {
        add(
          `identity.${name}`,
          Prisma.sql`delete from identity.${ident(name)} where tenant_id = ${tenantId}::uuid returning 1`,
        );
      }
      const ctes = Prisma.join(
        parts.map((p, i) => Prisma.sql`${Prisma.raw(`d${i}`)} as (${p})`),
        ', ',
      );
      const counts = Prisma.join(
        parts.map((_, i) => Prisma.raw(`(select count(*) from d${i})::int as c${i}`)),
        ', ',
      );
      const [result] = await trx.$queryRaw<Array<Record<string, number>>>(
        Prisma.sql`with ${ctes} select ${counts}`,
      );
      // a row two parts match is deleted, and counted, once
      const out: Record<string, number> = {};
      labels.forEach((label, i) => {
        const n = Number(result?.[`c${i}`] ?? 0);
        if (n > 0) out[label] = (out[label] ?? 0) + n;
      });
      return out;
    },
    { maxWaitMs: 30_000, timeoutMs: 10 * 60_000 },
  );
}

/** An open stocktake of the first site with a few assets already counted, so the Stocktakes screen has work in it. */
export async function seedStocktake(trx: Tx, tenantId: string, by: string | null): Promise<void> {
  const place = await trx.location.findFirst({
    where: { archived_at: null, parent_id: null },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true },
  });
  if (!place) return;
  const subtree = await trx.$queryRaw<Array<{ id: string }>>`
    with recursive t as (
      select id from app.location where id = ${place.id}::uuid
      union all
      select l.id from app.location l join t on l.parent_id = t.id where l.archived_at is null)
    select id::text as id from t`;
  const assets = await trx.asset.findMany({
    where: { archived_at: null, location_id: { in: subtree.map((s) => s.id) } },
    orderBy: [{ asset_tag: 'asc' }],
    take: 40,
    select: { id: true, location_id: true },
  });
  const id = uuidv7();
  await trx.stocktake.create({
    data: {
      id,
      tenant_id: tenantId,
      name: `${place.name}: monthly count`,
      status: 'in_progress',
      location_id: place.id,
      include_sublocations: true,
      started_by: by,
      created_by: by,
    },
  });
  const now = Date.now();
  await trx.stocktake_item.createMany({
    data: assets.map((a, i) => ({
      id: uuidv7(),
      tenant_id: tenantId,
      stocktake_id: id,
      asset_id: a.id,
      expected: true,
      expected_location_id: a.location_id,
      // the first third is counted already; the rest is waiting for the reviewer's scans
      ...(i % 3 === 0
        ? {
            result: 'found',
            method: 'scan',
            scanned_location_id: a.location_id,
            counted_at: new Date(now - (i + 1) * 60_000),
            counted_by: by,
          }
        : {}),
    })),
  });
}
