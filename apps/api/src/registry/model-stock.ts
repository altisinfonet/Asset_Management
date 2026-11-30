import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { OutboxSubscribers } from '../outbox/index.js';
import {
  type Page,
  type SortTerm,
  bindingFor,
  decodeCursor,
  encodeCursor,
  problem,
} from '../platform/index.js';
import { OUTBOX_PUBLISHER, type OutboxPublisher } from '../ports/index.js';
import { Prisma, TenancyService, locationScopeSql, type Tx } from '../tenancy/index.js';
import type { ModelStockListQuery } from './schemas.js';

/**
 * Model stock (M2-REG-04, ED-42): the units of each model by state, and the per-model low-stock alert.
 *
 * The counts are ONE grouped statement over `asset_model_stock_idx` (tenant_id, model_id, status_id)
 * INCLUDE (location_id, archived_at): an index-only scan of the models of the page (or of the candidate
 * models of a `low_stock` filter), joined to the tenant's handful of status labels for the state type.
 * The location scope of the request (ED-26) is the usual `location_id IN (...)` predicate, so a scoped
 * principal counts only the assets inside its scope.
 */

export interface ModelStockCounts {
  total: number;
  in_stock: number;
  assigned: number;
  not_deployable: number;
  lost: number;
  archived: number;
}

export interface ModelStockDto {
  model_id: string;
  name: string;
  model_number: string | null;
  category: { id: string; name: string };
  manufacturer: { id: string; name: string } | null;
  image_attachment_id: string | null;
  min_in_stock: number | null;
  counts: ModelStockCounts;
  low_stock: boolean;
}

interface Row {
  id: string;
  name: string;
  model_number: string | null;
  category_id: string;
  category_name: string;
  manufacturer_id: string | null;
  manufacturer_name: string | null;
  image_attachment_id: string | null;
  min_in_stock: number | null;
  total: number;
  in_stock: number;
  assigned: number;
  not_deployable: number;
  lost: number;
  archived: number;
}

const TERMS: SortTerm[] = [
  { key: 'name', column: 'name', kind: 'string', direction: 'asc' },
  { key: 'id', column: 'id', kind: 'string', direction: 'asc' },
];

/**
 * The grouped count of the assets of the models `ids` (a SQL fragment yielding model ids). For each
 * model a lateral subquery groups its assets by status straight off the index, which returns them in
 * (model, status) order, so the grouping streams without a sort (measured on the perf seed: 14 ms for
 * 50,000 assets in 19 models, against 104 ms for a join of every asset row to its status label). Only
 * the few (model, status) groups are joined to the status labels for their state type.
 */
function countsSql(ids: Prisma.Sql): Prisma.Sql {
  const live = (when: Prisma.Sql) =>
    Prisma.sql`coalesce(sum(g.live) filter (where ${when}), 0)::int`;
  return Prisma.sql`
    select p.id as model_id,
           coalesce(sum(g.live), 0)::int as total,
           ${live(Prisma.sql`s.state_type = 'deployable'`)} as in_stock,
           ${live(Prisma.sql`s.state_type = 'deployed'`)} as assigned,
           ${live(Prisma.sql`s.state_type in ('undeployable', 'pending', 'archived')`)} as not_deployable,
           ${live(Prisma.sql`s.state_type = 'lost'`)} as lost,
           coalesce(sum(g.gone), 0)::int as archived
      from (${ids}) as p (id)
      cross join lateral (
        select a.tenant_id, a.status_id,
               count(*) filter (where a.archived_at is null) as live,
               count(*) filter (where a.archived_at is not null) as gone
          from app.asset a
         where a.model_id = p.id
           and ${locationScopeSql(Prisma.sql`a.location_id`)}
         group by a.tenant_id, a.status_id) g
      join app.status_label s on s.tenant_id = g.tenant_id and s.id = g.status_id
     group by p.id`;
}

const COUNT_COLUMNS = Prisma.sql`
  coalesce(c.total, 0) as total, coalesce(c.in_stock, 0) as in_stock, coalesce(c.assigned, 0) as assigned,
  coalesce(c.not_deployable, 0) as not_deployable, coalesce(c.lost, 0) as lost,
  coalesce(c.archived, 0) as archived`;

const LOW = Prisma.sql`(m.min_in_stock is not null and coalesce(c.in_stock, 0) <= m.min_in_stock)`;

function toDto(r: Row): ModelStockDto {
  const counts: ModelStockCounts = {
    total: Number(r.total),
    in_stock: Number(r.in_stock),
    assigned: Number(r.assigned),
    not_deployable: Number(r.not_deployable),
    lost: Number(r.lost),
    archived: Number(r.archived),
  };
  return {
    model_id: r.id,
    name: r.name,
    model_number: r.model_number,
    category: { id: r.category_id, name: r.category_name },
    manufacturer:
      r.manufacturer_id && r.manufacturer_name
        ? { id: r.manufacturer_id, name: r.manufacturer_name }
        : null,
    image_attachment_id: r.image_attachment_id,
    min_in_stock: r.min_in_stock,
    counts,
    low_stock: r.min_in_stock !== null && counts.in_stock <= r.min_in_stock,
  };
}

/** The model columns plus category and manufacturer names, for the models `m` joined to counts `c`. */
const SELECT = Prisma.sql`
  m.id, m.name, m.model_number, m.category_id, cat.name as category_name, m.manufacturer_id,
  mf.name as manufacturer_name, m.image_attachment_id, m.min_in_stock`;
const JOINS = Prisma.sql`
  join app.category cat on cat.tenant_id = m.tenant_id and cat.id = m.category_id
  left join app.manufacturer mf on mf.tenant_id = m.tenant_id and mf.id = m.manufacturer_id`;

/** SQL of one page of `GET /v1/model-stock` (exported for the perf test's plan check). */
export function modelStockListSql(
  q: Pick<ModelStockListQuery, 'q' | 'category_id' | 'manufacturer_id' | 'low_stock' | 'limit'>,
  after?: [string, string],
): Prisma.Sql {
  const conds: Prisma.Sql[] = [Prisma.sql`m.archived_at is null`];
  if (q.q) {
    const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(Prisma.sql`(m.name ilike ${like} or m.model_number ilike ${like})`);
  }
  if (q.category_id) conds.push(Prisma.sql`m.category_id = ${q.category_id}::uuid`);
  if (q.manufacturer_id) conds.push(Prisma.sql`m.manufacturer_id = ${q.manufacturer_id}::uuid`);
  if (q.low_stock === true) conds.push(Prisma.sql`m.min_in_stock is not null`);
  const keyset = after ? Prisma.sql`(m.name, m.id) > (${after[0]}, ${after[1]}::uuid)` : null;
  const where = (extra: Prisma.Sql[]) => Prisma.join([...conds, ...extra], ' and ');

  if (q.low_stock === undefined) {
    // the page first, then the counts of exactly its models
    return Prisma.sql`
      with page as (
        select m.* from app.asset_model m
         where ${where(keyset ? [keyset] : [])}
         order by m.name, m.id
         limit ${q.limit + 1}
      ), c as (${countsSql(Prisma.sql`select id from page`)})
      select ${SELECT}, ${COUNT_COLUMNS}
        from page m left join c on c.model_id = m.id ${JOINS}
       order by m.name, m.id`;
  }
  // a low-stock filter needs the counts of every candidate model before it can page
  return Prisma.sql`
    with cand as (select m.id from app.asset_model m where ${where([])}),
         c as (${countsSql(Prisma.sql`select id from cand`)})
    select ${SELECT}, ${COUNT_COLUMNS}
      from app.asset_model m
      join cand on cand.id = m.id
      left join c on c.model_id = m.id ${JOINS}
     where ${q.low_stock ? LOW : Prisma.sql`not ${LOW}`}
       ${keyset ? Prisma.sql`and ${keyset}` : Prisma.empty}
     order by m.name, m.id
     limit ${q.limit + 1}`;
}

@Injectable()
export class ModelStockService {
  constructor(private readonly tenancy: TenancyService) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  async list(auth: AuthContext, q: ModelStockListQuery): Promise<Page<ModelStockDto>> {
    const filters = {
      q: q.q,
      category_id: q.category_id,
      manufacturer_id: q.manufacturer_id,
      low_stock: q.low_stock,
    };
    const binding = bindingFor(TERMS, filters);
    const after = q.cursor
      ? (decodeCursor(q.cursor, TERMS, binding) as [string, string])
      : undefined;
    return this.tx(auth, async (trx) => {
      const rows = await trx.$queryRaw<Row[]>(modelStockListSql(q, after));
      const hasMore = rows.length > q.limit;
      const data = hasMore ? rows.slice(0, q.limit) : rows;
      const last = data.at(-1);
      const page: Page<ModelStockDto>['page'] = {
        next_cursor:
          hasMore && last
            ? encodeCursor(TERMS, binding, last as unknown as Record<string, unknown>)
            : null,
        has_more: hasMore,
      };
      if (q.include_total) {
        const all = await trx.$queryRaw<Row[]>(
          modelStockListSql({ ...q, limit: 1_000_000 }, undefined),
        );
        page.total = all.length;
      }
      return { data: data.map(toDto), page };
    });
  }

  async get(auth: AuthContext, id: string): Promise<ModelStockDto> {
    return this.tx(auth, async (trx) => {
      const rows = await trx.$queryRaw<Row[]>`
        with c as (${countsSql(Prisma.sql`select ${id}::uuid`)})
        select ${SELECT}, ${COUNT_COLUMNS}
          from app.asset_model m left join c on c.model_id = m.id ${JOINS}
         where m.id = ${id}::uuid`;
      const row = rows[0];
      if (!row) throw problem.notFound('Model not found.');
      return toDto(row);
    });
  }
}

// ------------------------------------------------------------------------------- the alert

export type ModelStockChange = 'raised' | 'cleared' | null;

/**
 * Re-evaluates the low-stock latch of one model (ED-42), in the outbox relay's transaction, after the
 * change that queued `asset_model.stock_changed` has committed. The model row is locked first (`FOR NO
 * KEY UPDATE`: asset inserts that only check the foreign key are not blocked), then the in-stock units
 * are counted in a new statement, so two evaluations of one model run one after the other and the second
 * sees the first one's latch. The count is organisation-wide (no location scope: the relay acts for
 * nobody). LOW = a minimum is set, the model is live and `in_stock <= min_in_stock`. Entering LOW inserts
 * the latch row and publishes `asset_model.low_stock` once; leaving it deletes the row (re-arm).
 */
export async function reevaluateModelStock(
  trx: Tx,
  outbox: OutboxPublisher,
  modelId: string,
): Promise<ModelStockChange> {
  const models = await trx.$queryRaw<
    Array<{ id: string; min_in_stock: number | null; archived_at: Date | null }>
  >`select id, min_in_stock, archived_at from app.asset_model where id = ${modelId}::uuid for no key update`;
  const model = models[0];
  if (!model) return null;
  const [count] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n
      from app.asset a
      join app.status_label s on s.tenant_id = a.tenant_id and s.id = a.status_id
     where a.model_id = ${modelId}::uuid and a.archived_at is null and s.state_type = 'deployable'`;
  const inStock = Number(count?.n ?? 0);
  const low = model.min_in_stock !== null && !model.archived_at && inStock <= model.min_in_stock;
  if (low) {
    const inserted = await trx.$queryRaw<Array<{ model_id: string }>>`
      insert into app.asset_model_stock_alert (tenant_id, model_id)
      values ((select nullif(current_setting('app.tenant_id', true), '')::uuid), ${modelId}::uuid)
      on conflict do nothing
      returning model_id`;
    if (inserted.length === 0) return null;
    await outbox.publish(trx, {
      type: 'asset_model.low_stock',
      aggregateType: 'asset_model',
      aggregateId: modelId,
      payload: { modelId },
    });
    return 'raised';
  }
  const deleted = await trx.$queryRaw<Array<{ model_id: string }>>`
    delete from app.asset_model_stock_alert where model_id = ${modelId}::uuid returning model_id`;
  return deleted.length > 0 ? 'cleared' : null;
}

/** Subscribes the re-evaluation to the outbox relay (which runs in the worker role). */
@Injectable()
export class ModelStockSubscriber implements OnModuleInit {
  constructor(
    private readonly subscribers: OutboxSubscribers,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
  ) {}

  onModuleInit(): void {
    this.subscribers.subscribe('asset_model.stock_changed', async (event, { tx }) => {
      const id =
        typeof event.payload.modelId === 'string' ? event.payload.modelId : event.aggregateId;
      await reevaluateModelStock(tx, this.outbox, id);
    });
  }
}
