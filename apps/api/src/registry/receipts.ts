import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { type FieldError, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { Prisma, TenancyService, type Tx } from '../tenancy/index.js';
import { assetScopeSql } from './asset-queries.js';
import { AssetRefs } from './asset-refs.js';
import { AssetsFacade } from './assets.facade.js';
import { RegistryBase, invalidRef } from './registry-base.js';
import type { AssetCreate, ReceiptCheck, ReceiptCreate } from './schemas.js';

/**
 * Receiving units (M2-REG-04, ED-42): one delivery of N serialised units of one model. Every unit is an
 * ordinary asset created through `AssetsFacade.createInTx` (validation, the automatic tag of its
 * category, its own `created` history event, the `asset.created` outbox event), all in the request's
 * ONE transaction, so a refused unit refuses the receipt. The receipt is audited once
 * (`asset_receipt.created`); `asset.receipt_id` lets the asset list and the label batch select exactly
 * these units. The route requires an Idempotency-Key: a retry replays the stored answer.
 */

export interface SerialProblem {
  index: number;
  serial: string;
  code: 'duplicate' | 'serial-taken';
  message: string;
  asset_id: string | null;
  asset_tag: string | null;
}

export interface AssetReceiptDto {
  id: string;
  model_id: string;
  location_id: string | null;
  count: number;
  created_at: string;
  assets: Array<{ id: string; asset_tag: string; serial: string }>;
}

/**
 * The entries of `serials` a receipt would refuse: a repeat inside the list (every entry after the first,
 * ignoring case) and a serial number a live asset already has (ED-35's rule and words). For a
 * location-scoped principal an asset outside its scope is "another asset" (uniqueness is tenant-wide,
 * ED-26: the value is used, not where or by what).
 */
export async function serialProblems(
  trx: Tx,
  serials: readonly string[],
): Promise<SerialProblem[]> {
  const out: SerialProblem[] = [];
  const first = new Map<string, number>();
  const keys: string[] = [];
  serials.forEach((raw, index) => {
    const serial = raw.trim();
    if (!serial) return;
    const key = serial.toLowerCase();
    if (first.has(key)) {
      out.push({
        index,
        serial,
        code: 'duplicate',
        message: `Serial number ${serial} appears more than once in the list.`,
        asset_id: null,
        asset_tag: null,
      });
    } else {
      first.set(key, index);
      keys.push(key);
    }
  });
  if (keys.length > 0) {
    const taken = await trx.$queryRaw<
      Array<{ id: string; asset_tag: string; serial_key: string; visible: boolean }>
    >`
      select a.id, a.asset_tag, a.serial_key, ${assetScopeSql()} as visible
        from app.asset a
       where a.serial_key in (${Prisma.join(keys)}) and a.archived_at is null
       order by a.id`;
    const byKey = new Map<string, { id: string; asset_tag: string; visible: boolean }>();
    for (const t of taken) {
      const seen = byKey.get(t.serial_key);
      if (!seen || (!seen.visible && t.visible)) byKey.set(t.serial_key, t);
    }
    for (const [key, index] of first) {
      const hit = byKey.get(key);
      if (!hit) continue;
      const serial = serials[index]!.trim();
      out.push({
        index,
        serial,
        code: 'serial-taken',
        message: `Serial number ${serial} is already used by ${hit.visible ? hit.asset_tag : 'another asset'}.`,
        asset_id: hit.visible ? hit.id : null,
        asset_tag: hit.visible ? hit.asset_tag : null,
      });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

@Injectable()
export class AssetReceiptsService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    private readonly assets: AssetsFacade,
  ) {
    super(tenancy, audit, outbox);
  }

  /** `POST /v1/asset-receipts/check`: writes nothing. */
  async check(auth: AuthContext, body: ReceiptCheck): Promise<{ data: SerialProblem[] }> {
    return this.tx(auth, async (trx) => ({ data: await serialProblems(trx, body.serials) }));
  }

  /** `POST /v1/asset-receipts`: every unit or none. */
  async create(auth: AuthContext, body: ReceiptCreate): Promise<AssetReceiptDto> {
    return this.tx(auth, async (trx) => {
      const refs = AssetRefs.for(trx);
      const model = await refs.model(body.model_id);
      if (!model || model.archived_at) {
        throw problem.validation([invalidRef('/model_id', 'No such model.')]);
      }
      const errors: FieldError[] = (await serialProblems(trx, body.serials)).map((p) => ({
        pointer: `/serials/${p.index}`,
        message: p.message,
        code: p.code,
      }));
      if (body.status_id) {
        const status = await refs.status(body.status_id);
        if (status && !status.archived_at && status.state_type === 'deployed') {
          errors.push({
            pointer: '/status_id',
            message:
              'A received unit cannot start in a status of type "deployed": nobody holds it yet.',
            code: 'invalid',
          });
        }
      }
      if (errors.length > 0) throw problem.validation(errors);

      const base: AssetCreate = {
        category_id: model.category_id,
        model_id: model.id,
        ...(body.status_id ? { status_id: body.status_id } : {}),
        location_id: body.location_id ?? null,
        department_id: body.department_id ?? null,
        vendor_id: body.vendor_id ?? null,
        purchase_date: body.purchase_date ?? null,
        purchase_cost: body.purchase_cost ?? null,
        order_number: body.order_number ?? null,
        notes: body.notes ?? null,
        name: body.name ?? null,
      };
      // every reference, the scope rule and the category's required custom fields, before any write
      await this.assets.createInTx(trx, auth, base, undefined, '', { dryRun: true });
      // M6-BILL-02 (ED-77): every unit must fit the plan, or none is received
      await this.assets.assertAssetCapacity(trx, auth, body.serials.length);
      // checked once for all the units: they do not count the organisation's assets again one by one
      const capacity = { cleared: body.serials.length };

      const id = uuidv7();
      const receipt = await trx.asset_receipt.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          model_id: model.id,
          location_id: body.location_id ?? null,
          unit_count: body.serials.length,
          created_by: auth.userId,
        },
      });
      const created: AssetReceiptDto['assets'] = [];
      for (const serial of body.serials) {
        const { asset } = await this.assets.createInTx(
          trx,
          auth,
          { ...base, serial },
          { receipt_id: id },
          '',
          { receiptId: id, audit: false, capacity },
        );
        created.push({ id: asset.id, asset_tag: asset.asset_tag, serial });
      }
      await this.audit.write(trx, {
        action: 'asset_receipt.created',
        entityType: 'asset_receipt',
        entityId: id,
        before: null,
        after: {
          model_id: model.id,
          count: created.length,
          location_id: body.location_id ?? null,
          status_id: body.status_id ?? null,
          order_number: body.order_number ?? null,
        },
        meta: {
          asset_ids: created.map((a) => a.id),
          first_tag: created[0]?.asset_tag,
          last_tag: created.at(-1)?.asset_tag,
        },
      });
      return {
        id,
        model_id: model.id,
        location_id: receipt.location_id,
        count: created.length,
        created_at: receipt.created_at.toISOString(),
        assets: created,
      };
    });
  }
}
