import type { Tx } from '../tenancy/index.js';

/** The 100-asset activation milestone (plan decision 20: "activation: 100 assets ..."). */
export const ACTIVATION_ASSET_COUNT = 100;

/**
 * Activation events of the beta metrics (M4-TOPS-03, ED-60): written ONCE per organisation, in the transaction of
 * the change that causes them, into `app.tenant_onboarding` (RLS: only the organisation's own row).
 *
 * Cheap on the hot path: one primary-key read per call once both asset milestones are set. Never blocks a writer:
 * the row is updated only while the timestamp is still null and only when no other open transaction holds it
 * (`for update skip locked`); that other transaction is setting the same timestamp, and if it rolls back the next
 * event sets it. A missing row (an organisation created before 0233) is created with the guide `not_offered`.
 */
async function ensureRow(trx: Tx, tenantId: string): Promise<void> {
  // ON CONFLICT DO NOTHING: takes no lock on an existing row.
  await trx.$executeRaw`
    insert into app.tenant_onboarding (tenant_id) values (${tenantId}::uuid) on conflict (tenant_id) do nothing`;
}

type Column = 'first_asset_at' | 'hundred_assets_at' | 'first_label_printed_at';

/** Sets one activation timestamp if it is still empty; never waits for another transaction. */
async function setOnce(trx: Tx, tenantId: string, column: Column): Promise<void> {
  // The column name comes from the fixed union above, never from input.
  switch (column) {
    case 'first_asset_at':
      await trx.$executeRaw`
        update app.tenant_onboarding o set first_asset_at = now()
         where o.tenant_id = ${tenantId}::uuid and o.first_asset_at is null
           and exists (select 1 from app.tenant_onboarding l
                        where l.tenant_id = o.tenant_id for update skip locked)`;
      return;
    case 'hundred_assets_at':
      await trx.$executeRaw`
        update app.tenant_onboarding o set hundred_assets_at = now()
         where o.tenant_id = ${tenantId}::uuid and o.hundred_assets_at is null
           and exists (select 1 from app.tenant_onboarding l
                        where l.tenant_id = o.tenant_id for update skip locked)`;
      return;
    case 'first_label_printed_at':
      await trx.$executeRaw`
        update app.tenant_onboarding o set first_label_printed_at = now()
         where o.tenant_id = ${tenantId}::uuid and o.first_label_printed_at is null
           and exists (select 1 from app.tenant_onboarding l
                        where l.tenant_id = o.tenant_id for update skip locked)`;
      return;
  }
}

/** After an asset was created (every path goes through the registry facade's `createInTx`). */
export async function recordAssetCreated(trx: Tx, tenantId: string): Promise<void> {
  const row = await trx.tenant_onboarding.findUnique({
    where: { tenant_id: tenantId },
    select: { first_asset_at: true, hundred_assets_at: true },
  });
  if (row?.first_asset_at && row.hundred_assets_at) return;
  if (!row) await ensureRow(trx, tenantId);
  if (!row?.first_asset_at) await setOnce(trx, tenantId, 'first_asset_at');
  if (!row?.hundred_assets_at) {
    // RLS limits the count to this organisation; it includes the asset just written.
    const [counted] = await trx.$queryRaw<Array<{ n: number }>>`
      select count(*)::int as n from app.asset where archived_at is null`;
    if ((counted?.n ?? 0) >= ACTIVATION_ASSET_COUNT) {
      await setOnce(trx, tenantId, 'hundred_assets_at');
    }
  }
}

/** After a label sheet was rendered (the worker's `label.render`, batch now `ready`). */
export async function recordLabelPrinted(trx: Tx, tenantId: string): Promise<void> {
  const row = await trx.tenant_onboarding.findUnique({
    where: { tenant_id: tenantId },
    select: { first_label_printed_at: true },
  });
  if (row?.first_label_printed_at) return;
  if (!row) await ensureRow(trx, tenantId);
  await setOnce(trx, tenantId, 'first_label_printed_at');
}
