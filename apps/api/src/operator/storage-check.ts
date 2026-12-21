import { randomInt, randomUUID } from 'node:crypto';
import {
  isObjectKey,
  keyBelongsToTenant,
  newObjectKey,
  type S3StorageAdapter,
  STORAGE_TEST_OWNER,
} from '../storage/index.js';

/**
 * The test of a storage account before it is switched on (ED-102): can the server use the bucket, and are the files of
 * the storage in use there too. A safety net against the worst mistake (a switch after which customers' files are
 * gone); the proof that a copy is complete is the developer's full comparison (runbooks/move-files.md).
 */
export const STORAGE_ERRORS = [
  'wrong-key',
  'no-bucket',
  'wrong-region',
  'not-allowed',
  'unreachable',
  'failed',
] as const;
export type StorageErrorCode = (typeof STORAGE_ERRORS)[number];

const MESSAGES: Record<StorageErrorCode, string> = {
  'wrong-key': 'The storage did not accept the access key ID or the secret key. Check both.',
  'no-bucket': 'There is no bucket with this name in this account. Check the name.',
  'wrong-region': 'The bucket is in another region. Check the region.',
  'not-allowed':
    'The key is not allowed to do everything the service needs: list, read, write and delete files in this bucket.',
  unreachable:
    'The server could not reach the storage. Check the account ID or the region, then try again.',
  failed: 'The storage answered with an error. Try again in a few minutes.',
};

export interface StorageFailure {
  code: StorageErrorCode;
  message: string;
}
/** null: the step passed. */
export type StepResult = StorageFailure | null;

const failure = (code: StorageErrorCode): StorageFailure => ({ code, message: MESSAGES[code] });

const BY_NAME: Record<string, StorageErrorCode> = {
  InvalidAccessKeyId: 'wrong-key',
  SignatureDoesNotMatch: 'wrong-key',
  Unauthorized: 'wrong-key',
  NoSuchBucket: 'no-bucket',
  AuthorizationHeaderMalformed: 'wrong-region',
  PermanentRedirect: 'wrong-region',
  IllegalLocationConstraintException: 'wrong-region',
  AccessDenied: 'not-allowed',
};

/** What a storage error means for the operator. Never the provider's own text: it can repeat the key or a signature. */
export function plainStorageError(err: unknown): StorageFailure {
  const e = err as {
    name?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  } | null;
  const named = BY_NAME[e?.name ?? ''];
  if (named) return failure(named);
  const status = e?.$metadata?.httpStatusCode;
  if (status === undefined) return failure('unreachable');
  // R2 answers a key of the wrong length with 400 InvalidArgument "Credential access key has length ..."
  if (status === 401 || (status === 400 && /credential/i.test(e?.message ?? ''))) {
    return failure('wrong-key');
  }
  if (status === 301 || status === 307) return failure('wrong-region');
  if (status === 403) return failure('not-allowed');
  if (status === 404) return failure('no-bucket');
  return failure('failed');
}

const TEST_FOLDER = `tenants/${STORAGE_TEST_OWNER}/` as const;
export const newTestKey = (): string => newObjectKey(STORAGE_TEST_OWNER);
/** What is in a test file; the browser is told to upload exactly this. */
export const testContent = (key: string): string => `Storage test ${key.split('/').at(-1)}`;
export const TEST_CONTENT_TYPE = 'text/plain';

/** Removes every test file, also one that a browser uploaded and nobody reported. */
export async function clearTestFiles(target: S3StorageAdapter): Promise<void> {
  const { files } = await target.list({ prefix: TEST_FOLDER, limit: 1000 });
  for (const { key } of files) if (isObjectKey(key)) await target.delete(key);
}

export async function readText(target: S3StorageAdapter, key: string): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await target.read(key)) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

/** Step 1: the server lists, writes, reads back and deletes a small file. Leaves nothing behind. */
export async function checkServer(target: S3StorageAdapter): Promise<StepResult> {
  const key = newTestKey();
  let written = false;
  try {
    await clearTestFiles(target);
    // a store that answers "not allowed" for a missing file would look like an outage to the product
    if ((await target.head(key)) !== null) return failure('failed');
    written = true;
    await target.write(key, Buffer.from(testContent(key)), { contentType: TEST_CONTENT_TYPE });
    if ((await readText(target, key)) !== testContent(key)) return failure('failed');
    await target.delete(key);
    written = (await target.head(key)) !== null;
    return written ? failure('not-allowed') : null;
  } catch (err) {
    return plainStorageError(err);
  } finally {
    if (written) await target.delete(key).catch(() => undefined);
  }
}

interface StoredFile {
  key: string;
  sizeBytes: number;
}
export interface FilesResult {
  checked: number;
  missing: number;
}

/** How many files are looked at. */
export const FILES_CHECKED = 200;
const AT_ONCE = 10;

/** Runs `work` on every item, ten at a time. */
async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

const oneOf = <T>(items: readonly T[]): T => items[randomInt(items.length)]!;

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** A customer's file: the keys of the product, without our test files. */
const isFile = ({ key }: StoredFile) =>
  isObjectKey(key) && !keyBelongsToTenant(key, STORAGE_TEST_OWNER);

/**
 * A place to start in a folder of files named by UUID: half of the time a random one, half of the time one of a
 * random moment, because the ids made from the time (version 7) are all close together at the start.
 */
function randomPosition(): string {
  if (randomInt(2) === 0) return randomUUID();
  const from = Date.UTC(2024, 0, 1);
  const at = (from + Math.floor(Math.random() * (Date.now() - from)))
    .toString(16)
    .padStart(12, '0');
  return `${at.slice(0, 8)}-${at.slice(8)}-7000-8000-000000000000`;
}

/**
 * Files spread over the whole storage: at first one of every organisation (up to the limit), so a small one that was
 * forgotten is found next to one with a million files; then a random organisation, a random year and a random place in
 * it, until there are enough or every file is taken.
 */
async function sample(from: S3StorageAdapter, limit: number): Promise<StoredFile[]> {
  const chosen = new Map<string, StoredFile>();
  const years = new Map<string, string[]>();

  /** One file not chosen yet of an organisation; false: there is none left. */
  const takeOne = async (org: string): Promise<boolean> => {
    if (!years.has(org)) {
      const all = await from.listFolders(`tenants/${org}/`);
      if (!years.has(org)) years.set(org, all);
    }
    for (let left = years.get(org)!; left.length > 0; left = years.get(org)!) {
      const year = oneOf(left);
      const prefix = `tenants/${org}/${year}/` as const;
      const somewhere = { prefix, startAfter: `${prefix}${randomPosition()}`, limit: 50 };
      for (const page of [somewhere, { prefix, limit: 1000 }]) {
        const { files, more } = await from.list(page);
        const fresh = files.filter((f) => isFile(f) && !chosen.has(f.key));
        if (fresh.length > 0) {
          const file = oneOf(fresh);
          chosen.set(file.key, file);
          return true;
        }
        if (page === somewhere) continue;
        // nothing new in the whole folder, or in the first thousand of a large one: another year, or nothing
        if (more) return true;
        years.set(
          org,
          years.get(org)!.filter((y) => y !== year),
        );
      }
    }
    return false;
  };

  let orgs = shuffled(await from.listFolders('tenants/')).filter((o) => o !== STORAGE_TEST_OWNER);
  await each(orgs.slice(0, limit), async (org) => void (await takeOne(org)));
  // the bound only stops an endless search in a storage that changes all the time
  for (let round = 0; chosen.size < limit && orgs.length > 0 && round < limit; round++) {
    const done = new Set<string>();
    const turns = Array.from({ length: Math.min(AT_ONCE, limit - chosen.size) }, () => oneOf(orgs));
    await each(turns, async (org) => {
      if (!(await takeOne(org))) done.add(org);
    });
    orgs = orgs.filter((o) => !done.has(o));
  }
  return [...chosen.values()].slice(0, limit);
}

/**
 * Step 3: are the files of `from` in `to`, with the same size? All of them when there are at most `limit`, else a
 * sample. A file that is no longer in `from` either was deleted while the check ran: it is not missing.
 */
export async function checkFiles(
  from: S3StorageAdapter,
  to: S3StorageAdapter,
  limit = FILES_CHECKED,
): Promise<FilesResult> {
  const first = await from.list({ prefix: 'tenants/', limit: 1000 });
  const all = first.files.filter(isFile);
  const files = !first.more && all.length <= limit ? all : await sample(from, limit);
  const result = { checked: 0, missing: 0 };
  await each(files, async ({ key, sizeBytes }) => {
    const copy = await to.head(key);
    if (copy?.sizeBytes !== sizeBytes) {
      const now = await from.head(key);
      if (!now) return;
      if (copy?.sizeBytes !== now.sizeBytes) result.missing += 1;
    }
    result.checked += 1;
  });
  return result;
}
