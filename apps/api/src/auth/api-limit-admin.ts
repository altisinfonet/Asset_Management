import { uuidv7 } from '../ids/uuidv7.js';

/** What `cli tenant:api-limit --per-minute` accepts: a number, `unlimited`, or `default` (remove the override). */
export type ApiLimitSetting =
  { kind: 'limit'; perMinute: number } | { kind: 'unlimited' } | { kind: 'default' };

/** Parses `--per-minute`; null when it is none of the accepted forms. */
export function parseApiLimitSetting(raw: string | undefined): ApiLimitSetting | null {
  if (raw === undefined) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'unlimited') return { kind: 'unlimited' };
  if (v === 'default') return { kind: 'default' };
  if (!/^\d{1,7}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 1_000_000 ? { kind: 'limit', perMinute: n } : null;
}

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/**
 * Sets (or removes) an organisation's own API rate limit (M5-API-02, ED-75) as the owner role, and records it in the
 * operator audit (`operator.organisation.api_limit_set`). The api instances pick it up within LIMIT_CACHE_MS.
 * Returns null when there is no organisation with that slug.
 */
export async function setTenantApiLimit(
  client: Queryable,
  input: { slug: string; setting: ApiLimitSetting; note?: string; subject: string },
): Promise<{ tenantId: string; perMinute: number | null | 'default' } | null> {
  const found = await client.query(
    'select tenant_id::text as tenant_id from identity.tenant_directory where slug = $1',
    [input.slug],
  );
  const tenantId = found.rows[0]?.tenant_id as string | undefined;
  if (!tenantId) return null;
  await client.query('begin');
  try {
    if (input.setting.kind === 'default') {
      await client.query('delete from identity.tenant_api_limit where tenant_id = $1', [tenantId]);
    } else {
      const perMinute = input.setting.kind === 'limit' ? input.setting.perMinute : null;
      await client.query(
        `insert into identity.tenant_api_limit (tenant_id, requests_per_minute, note, updated_at, updated_by)
         values ($1, $2, $3, now(), $4)
         on conflict (tenant_id) do update
           set requests_per_minute = excluded.requests_per_minute, note = excluded.note,
               updated_at = now(), updated_by = excluded.updated_by`,
        [tenantId, perMinute, input.note ?? null, input.subject.slice(0, 320)],
      );
    }
    const value =
      input.setting.kind === 'limit'
        ? input.setting.perMinute
        : input.setting.kind === 'unlimited'
          ? null
          : 'default';
    await client.query(
      `insert into identity.operator_audit (id, action, outcome, subject, tenant_id, detail)
       values ($1, 'operator.organisation.api_limit_set', 'succeeded', $2, $3, $4::jsonb)`,
      [
        uuidv7(),
        input.subject.slice(0, 320),
        tenantId,
        JSON.stringify({ slug: input.slug, requests_per_minute: value, note: input.note ?? null }),
      ],
    );
    await client.query('commit');
    return { tenantId, perMinute: value };
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}
