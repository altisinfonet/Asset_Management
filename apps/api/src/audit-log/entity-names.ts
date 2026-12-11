import { Prisma, type Tx } from '../tenancy/index.js';

/**
 * Readable names of the records audit entries point at (M5-AUD-01, ED-73), looked up when a page is read: the
 * name as it is NOW (the entry's diff keeps what it was then). A record that no longer exists, or a type without a
 * name (a seat, a bulk operation, a session), has none and the screen shows no link. Each type is one query over
 * the ids of the page, under the reader's row-level security (only the organisation's own rows).
 *
 * The SQL below is fixed text per entity type, never built from the entry.
 */
const NAME_SQL: Readonly<Record<string, string>> = {
  asset: `select id::text as id, concat_ws(' - ', asset_tag, nullif(name, '')) as name from app.asset`,
  person: `select id::text as id, display_name as name from app.person`,
  user: `select id::text as id, coalesce(nullif(display_name, ''), email) as name from app.user_account`,
  location: `select id::text as id, name from app.location`,
  license: `select id::text as id, name from app.license`,
  department: `select id::text as id, name from app.department`,
  accessory: `select id::text as id, name from app.accessory`,
  consumable: `select id::text as id, name from app.consumable`,
  loaner_pool: `select id::text as id, name from app.loaner_pool`,
  category: `select id::text as id, name from app.category`,
  model: `select id::text as id, name from app.asset_model`,
  manufacturer: `select id::text as id, name from app.manufacturer`,
  vendor: `select id::text as id, name from app.vendor`,
  status_label: `select id::text as id, name from app.status_label`,
  stocktake: `select id::text as id, name from app.stocktake`,
  repair: `select id::text as id, title as name from app.maintenance_record`,
  maintenance_record: `select id::text as id, title as name from app.maintenance_record`,
  custom_field: `select id::text as id, label as name from app.custom_field_def`,
  attachment: `select id::text as id, filename as name from app.attachment`,
  saved_view: `select id::text as id, name from app.saved_view`,
  import_template: `select id::text as id, name from app.import_template`,
  import_job: `select id::text as id, filename as name from app.import_job`,
  label_template: `select id::text as id, name from app.label_template`,
  integration_connection: `select id::text as id, label as name from app.integration_connection`,
  role: `select id::text as id, name from app.role`,
  api_key: `select id::text as id, name from app.api_key`,
  // ED-83: a Contact support message is named by its reference (`SR-...`)
  support_request: `select id::text as id, reference as name from app.support_request`,
  tenant: `select id::text as id, name from app.tenant`,
  tenant_settings: `select id::text as id, name from app.tenant`,
};

/** The entity types that have a name (the screen's drill-through needs one). */
export const NAMED_ENTITY_TYPES: readonly string[] = Object.keys(NAME_SQL);

/** `type:id` -> name, for every entry whose record still exists and has a name. */
export async function entityNames(
  trx: Tx,
  refs: ReadonlyArray<{ entity_type: string; entity_id: string | null }>,
): Promise<Map<string, string>> {
  const byType = new Map<string, Set<string>>();
  for (const r of refs) {
    if (!r.entity_id || !Object.hasOwn(NAME_SQL, r.entity_type)) continue;
    let ids = byType.get(r.entity_type);
    if (!ids) byType.set(r.entity_type, (ids = new Set()));
    ids.add(r.entity_id);
  }
  const names = new Map<string, string>();
  for (const [type, ids] of byType) {
    const rows = await trx.$queryRaw<Array<{ id: string; name: string | null }>>(
      Prisma.sql`${Prisma.raw(NAME_SQL[type]!)} where id = any(${[...ids]}::uuid[])`,
    );
    for (const row of rows) {
      if (row.name) names.set(`${type}:${row.id}`, row.name);
    }
  }
  return names;
}
