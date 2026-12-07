import type { Tx } from '../tenancy/index.js';
import { specOf } from './fields.js';
import { looseKey } from './values.js';

/** What an import shows instead of a secret cell. */
export const MASKED = '[hidden]';

/** The licence key's own words (its field key, label and synonyms) plus a few more ways files name it. */
const KEY_HEADERS: ReadonlySet<string> = new Set(
  [
    ...(() => {
      const spec = specOf('license', 'key');
      return spec ? [spec.key, spec.label, ...spec.synonyms] : [];
    })(),
    'serial key',
    'cd key',
    'activation code',
    'licence code',
    'license code',
  ].map(looseKey),
);

/**
 * Does this header name a licence key? Its loose form is one of the key's own words ("Key", "Product Key",
 * "Licence key", "Serial", "Serial number", "Activation key", "Serial key", ...), or one of its words is "key" /
 * "keys" ("CD-Key (Office)", "Windows keys").
 */
export function isKeyHeader(header: string): boolean {
  if (KEY_HEADERS.has(looseKey(header))) return true;
  return header
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((w) => w === 'key' || w === 'keys');
}

/**
 * The columns of an import whose cells are secrets (M5-LIC-04, ED-66), for a licence import:
 * the column mapped to the licence key, and every column whose header names a key whatever it is mapped to (so
 * the cells are hidden before the mapping is chosen too). No import response shows them (samples, the profile's
 * examples, the row reports, the error report, the values of a column); only the licence's audited reveal does.
 */
export function secretColumns(job: {
  entity_type: string;
  mapping: unknown;
  headers?: unknown;
}): Set<number> {
  if (job.entity_type !== 'license') return new Set();
  const out = new Set<number>();
  const columns =
    (job.mapping as { columns?: Array<{ index: number; target: string | null }> } | null)
      ?.columns ?? [];
  for (const c of columns) if (c.target === 'key') out.add(c.index);
  const headers = Array.isArray(job.headers) ? (job.headers as unknown[]) : [];
  headers.forEach((h, i) => {
    if (typeof h === 'string' && isKeyHeader(h)) out.add(i);
  });
  return out;
}

/** The cells with every secret column masked (an empty cell stays empty). */
export function maskCells(raw: string[], secrets: ReadonlySet<number>): string[] {
  if (secrets.size === 0) return raw;
  return raw.map((v, i) => (secrets.has(i) && v !== '' ? MASKED : v));
}

/** The stored sample rows with the secret cells masked. */
export function maskSamples(samples: unknown, secrets: ReadonlySet<number>): unknown {
  if (secrets.size === 0 || !Array.isArray(samples)) return samples;
  return samples.map((row) => (Array.isArray(row) ? maskCells(row as string[], secrets) : row));
}

/** The column profile with the example values of the secret columns masked. */
export function maskProfile(profile: unknown, secrets: ReadonlySet<number>): unknown {
  if (secrets.size === 0 || !Array.isArray(profile)) return profile;
  return (profile as Array<Record<string, unknown>>).map((c, i) => {
    const index = typeof c.index === 'number' ? c.index : i;
    if (!secrets.has(index) || !Array.isArray(c.samples)) return c;
    return { ...c, samples: (c.samples as string[]).map((v) => (v === '' ? '' : MASKED)) };
  });
}

/**
 * Once a licence import is over (committed, cancelled or failed), the key cells of its stored sample rows and
 * column examples are overwritten with {@link MASKED} at once instead of waiting for the import's 30-day
 * retention (ED-25, ED-66); the responses mask them anyway, this keeps them out of the database.
 */
export async function forgetSecretSamples(tx: Tx, jobId: string): Promise<void> {
  const job = await tx.import_job.findUnique({
    where: { id: jobId },
    select: { entity_type: true, headers: true, mapping: true, profile: true, samples: true },
  });
  if (!job || (job.profile === null && job.samples === null)) return;
  const secrets = secretColumns(job);
  if (secrets.size === 0) return;
  await tx.import_job.update({
    where: { id: jobId },
    data: {
      profile: maskProfile(job.profile, secrets) as never,
      samples: maskSamples(job.samples, secrets) as never,
    },
  });
}
