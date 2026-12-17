import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from '../ids/uuidv7.js';
import type { StorageAdapter } from '../ports/index.js';
import type { TenancyService } from '../tenancy/index.js';
import { buildArchive } from './archive-builder.js';

/** The CLI's export of one organisation was refused (unknown slug). */
export class TenantArchiveRefusedError extends Error {}

export interface TenantArchiveResult {
  tenantId: string;
  slug: string;
  status: string;
  path: string;
  sizeBytes: number;
  counts: Record<string, number>;
  fileCount: number;
  missingFiles: number;
  changedFiles: number;
}

/** The longest the export's one reading transaction may stay open (the job's limit, `data_export.run`). */
const EXPORT_TX_MS = 55 * 60_000;

/**
 * The full data export of ONE organisation written to a local file (M6-MON-03 single-organisation restore,
 * M6-TOPS-02; the archive of M4-SHA-02, ED-63, byte for byte the same layout as Settings > Data export).
 *
 * Used by the operator, never by a customer: `tenant:export --slug <slug> --out <file.zip>` against a database
 * restored to a side server at the time the customer asks for (docs/engineering/runbooks/backup-and-restore.md,
 * "Give back one organisation's data"). It reads in ONE tenant transaction of the runtime role (`app_user`,
 * FORCE RLS): only that organisation's rows can be read, whatever the database holds. Nothing is written to the
 * database (no `data_export` row, no audit row, no notification): the side database is thrown away afterwards.
 * Attachments are read through the storage port of the environment (the files bucket; an object deleted since is
 * listed as missing in the archive's manifest, never fails the export).
 */
export async function exportTenantArchive(
  deps: { tenancy: TenancyService; storage: StorageAdapter },
  input: { slug: string; out: string; appVersion: string; requestedBy: string },
): Promise<TenantArchiveResult> {
  const directory = await deps.tenancy.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({
      where: { slug: input.slug },
      select: { tenant_id: true, status: true },
    }),
  );
  if (!directory)
    throw new TenantArchiveRefusedError(`No organisation with the slug ${input.slug}.`);

  const workDir = await mkdtemp(join(tmpdir(), 'tenant-export-'));
  try {
    const createdAt = new Date();
    const built = await deps.tenancy.withTenantTx(
      { tenantId: directory.tenant_id },
      (tx) =>
        buildArchive({
          tx,
          storage: deps.storage,
          workDir,
          createdAt,
          appVersion: input.appVersion,
          exportId: uuidv7(),
          // the manifest's `requested_by`: who ran the command (no person of the organisation asked in the app)
          requestedBy: { id: '00000000-0000-0000-0000-000000000000', email: input.requestedBy },
          onProgress: async () => undefined,
        }),
      { timeoutMs: EXPORT_TX_MS, maxWaitMs: 30_000 },
    );
    await copyFile(built.path, input.out);
    const { size } = await stat(input.out);
    return {
      tenantId: directory.tenant_id,
      slug: input.slug,
      status: directory.status,
      path: input.out,
      sizeBytes: size,
      counts: built.counts,
      fileCount: built.fileCount,
      missingFiles: built.missingFiles.length,
      changedFiles: built.changedFiles.length,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
