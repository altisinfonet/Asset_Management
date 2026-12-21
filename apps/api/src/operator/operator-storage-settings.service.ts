import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  assertIfMatch,
  openServerStorage,
  openStorageAccount,
  problem,
} from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import {
  placeOf,
  sameBucket,
  sealSettingSecrets,
  serverFileOrigin,
  serverPlace,
  serverProvider,
  ServiceSettings,
  storageAddress,
  type StoragePlace,
  type StorageSettings,
} from '../service-settings/index.js';
import { parseObjectKey, type S3StorageAdapter, STORAGE_TEST_OWNER } from '../storage/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import { OperatorPaymentsService } from './operator-payments.service.js';
import type {
  CodeOnlyBody,
  StorageBrowserBody,
  StorageDraftBody,
} from './operator-settings.schemas.js';
import {
  type Change,
  changedMeanwhile,
  type Hints,
  notReady,
  secretDto,
  secretHint,
  type SettingRow,
  SettingsTab,
} from './settings-tab.js';
import {
  checkFiles,
  checkServer,
  clearTestFiles,
  type FilesResult,
  newTestKey,
  plainStorageError,
  readText,
  type StepResult,
  TEST_CONTENT_TYPE,
  testContent,
} from './storage-check.js';

/** A passed test counts this long; the switch repeats only the look for the files. */
const TEST_VALID_MS = 60 * 60_000;
/** The signed links of the browser's step. */
const BROWSER_LINKS_SECONDS = 600;

export interface Step {
  status: 'waiting' | 'passed' | 'failed' | 'not_needed';
  code: string | null;
  message: string | null;
}
export type FilesStep = Step & FilesResult;
/** `draft_test_steps`: results and counts, and the id of our own test file while the browser is at work. */
interface TestSteps {
  server: Step;
  browser: Step;
  files: FilesStep;
  browser_file: string | null;
}
/** What the operator's browser has to do (signed links, only in the answer of the test, never stored). */
export interface BrowserTest {
  upload_url: string;
  upload_headers: Record<string, string>;
  download_url: string;
  content: string;
}

const WAITING: Step = { status: 'waiting', code: null, message: null };
const PASSED: Step = { status: 'passed', code: null, message: null };
const NO_FILES = { checked: 0, missing: 0 };
const NOT_TESTED: TestSteps = {
  server: WAITING,
  browser: WAITING,
  files: { ...WAITING, ...NO_FILES },
  browser_file: null,
};
const stepOf = (failure: StepResult): Step => (failure ? { status: 'failed', ...failure } : PASSED);

const CORS_HINT =
  "The bucket's CORS rule is probably missing or not right: paste the rule shown below at the provider, wait a minute, then test again.";
const BROWSER_FAILURES = {
  'upload-failed': {
    code: 'upload-blocked',
    message: `Your browser could not upload a file to the storage. ${CORS_HINT}`,
  },
  'download-failed': {
    code: 'download-blocked',
    message: `Your browser could not read a file from the storage. ${CORS_HINT}`,
  },
  ok: {
    code: 'not-confirmed',
    message: 'The file your browser uploaded is not in the storage. Test again.',
  },
} as const;

const missingFiles = ({ missing, checked }: FilesResult, where: string): string =>
  missing === 1
    ? `1 of ${checked} checked files is missing in ${where}.`
    : `${missing} of ${checked} checked files are missing in ${where}.`;
const NEW_STORAGE = 'the new storage';
const KEY_LOST = 'The stored secret key can no longer be read. Enter it again and save.';

/** The storage in use: its bucket, and (when its key can be read) a client of it. */
interface InUse {
  place: StoragePlace;
  open: () => Promise<S3StorageAdapter | null>;
}

const draftOf = (row: SettingRow) => row.draft_settings as unknown as StorageSettings | null;
const stepsOf = (row: SettingRow) =>
  (row.draft_test_steps as unknown as TestSteps | null) ?? NOT_TESTED;

/**
 * The console's Storage tab (ED-102): which bucket the customers' files are in, Cloudflare R2 or Amazon S3. The rules
 * of the other tabs apply ({@link SettingsTab}); the account is a draft until it passed every step of its test:
 *
 *  1. the server writes, reads and deletes a small file;
 *  2. the operator's browser uploads and downloads one (the bucket's CORS rule cannot be proven otherwise);
 *  3. when it is another bucket than the one in use, the files are there ({@link checkFiles}).
 *
 * The app copies nothing: a developer does (runbooks/move-files.md). Step 3 runs again at the switch, and on the way
 * back to the server's storage: a switch after which files would be missing is refused, and there is no "switch anyway".
 */
@Injectable()
export class OperatorStorageSettingsService extends SettingsTab {
  constructor(
    @Inject(OPERATOR_DB) db: OperatorDb,
    @Inject(SECRET_BOX) box: SecretBox,
    @Inject(APP_CONFIG) config: AppConfig,
    payments: OperatorPaymentsService,
    audit: OperatorAuditService,
    inForce: ServiceSettings,
  ) {
    super(db, box, config, payments, audit, inForce);
  }

  /** `GET /v1/operator/settings/storage`. */
  async get() {
    return this.answer(await this.read('storage'));
  }

  private async answer(row: SettingRow, browserTest: BrowserTest | null = null) {
    const place = serverPlace(this.config);
    const account = (s: StorageSettings, hints: Hints) => ({
      provider: s.provider,
      bucket: s.bucket,
      access_key_id: s.access_key_id,
      account_id: s.provider === 'r2' ? s.account_id : null,
      jurisdiction: s.provider === 'r2' ? s.jurisdiction : null,
      region: s.provider === 's3' ? s.region : null,
      secret_key: secretDto(hints, 'secret_access_key'),
      address: storageAddress(s, this.config).origin,
    });
    const draft = draftOf(row);
    const { server, browser, files } = stepsOf(row);
    const validUntil = this.testValidUntil(row);
    return {
      version: row.version,
      body: {
        source: row.active ? ('console' as const) : ('server' as const),
        read_only: place === null,
        in_force: row.active
          ? account(row.settings as unknown as StorageSettings, row.secret_hints)
          : null,
        key_readable: !row.active || (await this.secretKey(row, false)) !== null,
        server: {
          provider: serverProvider(this.config),
          bucket: place?.bucket ?? null,
          address: serverFileOrigin(this.config),
        },
        draft: draft
          ? {
              ...account(draft, row.draft_secret_hints),
              same_bucket: this.isInUse(row, draft),
              tested_at: row.draft_tested_at?.toISOString() ?? null,
              steps: { server, browser, files },
            }
          : null,
        can_switch_on: validUntil !== null,
        test_valid_until: validUntil?.toISOString() ?? null,
        browser_test: browserTest,
        cors_rule: this.corsRule(),
        updated_at: row.updated_by ? row.updated_at.toISOString() : null,
        updated_by: row.updated_by,
      },
    };
  }

  /** What browsers may do in the bucket: R2 and S3 take the same JSON. */
  private corsRule(): string {
    const rule = {
      AllowedOrigins: [new URL(this.config.WEB_BASE_URL).origin],
      AllowedMethods: ['GET', 'PUT', 'HEAD'],
      AllowedHeaders: ['content-type', 'if-none-match'],
      ExposeHeaders: ['etag'],
      MaxAgeSeconds: 3600,
    };
    return JSON.stringify([rule], null, 2);
  }

  private testValidUntil(row: SettingRow): Date | null {
    if (!row.draft_settings || row.draft_test_ok !== true || !row.draft_tested_at) return null;
    const until = new Date(row.draft_tested_at.getTime() + TEST_VALID_MS);
    return until.getTime() > Date.now() ? until : null;
  }

  private async secretKey(row: SettingRow, draft: boolean): Promise<string | null> {
    const ciphertext = draft ? row.draft_secret_ciphertext : row.secret_ciphertext;
    return (await this.open('storage', ciphertext, draft)).secret_access_key ?? null;
  }

  /** Where the files are now. Refused on a server that keeps them on its own disk. */
  private inUse(row: SettingRow): InUse {
    const server = serverPlace(this.config);
    if (!server) {
      throw notReady(
        'This server keeps its files on its own disk. The storage can be set here only on a server that uses a bucket.',
      );
    }
    if (!row.active) {
      return { place: server, open: () => Promise.resolve(openServerStorage(this.config)) };
    }
    const settings = row.settings as unknown as StorageSettings;
    return {
      place: placeOf(settings, this.config),
      open: async () => {
        const secretAccessKey = await this.secretKey(row, false);
        return secretAccessKey
          ? openStorageAccount({ settings, secretAccessKey }, this.config, true)
          : null;
      },
    };
  }

  private isInUse(row: SettingRow, draft: StorageSettings): boolean {
    const now = row.active
      ? placeOf(row.settings as unknown as StorageSettings, this.config)
      : serverPlace(this.config);
    return now !== null && sameBucket(now, placeOf(draft, this.config));
  }

  /** A client of the draft's bucket, for a test or the switch. */
  private async openDraft(row: SettingRow, draft: StorageSettings): Promise<S3StorageAdapter> {
    const secretAccessKey = await this.secretKey(row, true);
    if (!secretAccessKey) throw notReady(KEY_LOST);
    return openStorageAccount({ settings: draft, secretAccessKey }, this.config, true);
  }

  // ------------------------------------------------------------------------------------- the draft

  /** `PUT /v1/operator/settings/storage`: saves the draft; its address is allowed in browsers from now on. */
  async saveDraft(body: StorageDraftBody, by: Change) {
    const row = await this.read('storage');
    assertIfMatch(by.ifMatch, row.version);
    this.inUse(row);
    const { code, secret_key: typed, ...settings } = body;
    const draft = row.draft_settings !== null;
    const base = row.draft_settings ?? (row.active ? row.settings : {});
    const next: Record<string, unknown> = settings;
    const changed = [...new Set([...Object.keys(next), ...Object.keys(base)])].filter(
      (k) => next[k] !== base[k],
    );
    // a stored key only ever goes to the bucket and account it was entered for
    const secret = typed ?? (changed.length === 0 ? await this.secretKey(row, draft) : null);
    if (!secret) {
      const message =
        changed.length === 0
          ? 'Enter the secret key: there is no stored one that can be read.'
          : 'Enter the secret key: it is asked again when anything else changes.';
      throw problem.validation([{ pointer: '/secret_key', code: 'required', message }]);
    }
    if (typed !== undefined) changed.push('secret_key');
    const secrets = { secret_access_key: secret };
    const sealed = await sealSettingSecrets(this.box, 'storage', secrets, true);
    const hints: Hints = { secret_access_key: secretHint(secret) };
    await this.change(
      'storage',
      'operator.settings.storage_saved',
      row,
      { ...by, code },
      { changed },
      (trx) => trx.$executeRaw`
        update identity.service_setting
           set draft_settings = ${JSON.stringify(settings)}::jsonb, draft_secret_ciphertext = ${sealed},
               draft_secret_hints = ${JSON.stringify(hints)}::jsonb,
               draft_tested_at = null, draft_test_ok = null, draft_test_error = null, draft_test_steps = null
         where section = 'storage'`,
    );
    return this.get();
  }

  // ------------------------------------------------------------------------------------- the test

  /**
   * `POST /v1/operator/settings/storage/test`: the server's step, the files, and the links for the browser's step. It
   * changes no setting, so no code is asked; the results count only for the draft they were made with.
   */
  async test(by: Change) {
    const row = await this.read('storage');
    assertIfMatch(by.ifMatch, row.version);
    const inUse = this.inUse(row);
    const draft = draftOf(row);
    if (!draft) throw notReady('There is no saved storage account to test. Save one first.');
    const target = await this.openDraft(row, draft);
    const steps: TestSteps = { ...NOT_TESTED };
    let browserTest: BrowserTest | null = null;
    try {
      steps.server = stepOf(await checkServer(target));
      if (steps.server.status === 'passed') {
        steps.files = sameBucket(inUse.place, placeOf(draft, this.config))
          ? { status: 'not_needed', code: null, message: null, ...NO_FILES }
          : await this.filesStep(inUse, target, NEW_STORAGE);
        const key = newTestKey();
        steps.browser_file = parseObjectKey(key)!.objectId;
        browserTest = await browserLinks(target, key);
      }
    } finally {
      target.close();
    }
    const { status, checked, missing } = steps.files;
    const detail = { server: steps.server.status, files: status, checked, missing };
    const failed = steps.server.status === 'failed' || status === 'failed';
    return this.answer(await this.storeTest(row, draft, by, steps, detail, failed), browserTest);
  }

  /**
   * `POST /v1/operator/settings/storage/test/browser`: what the browser saw. An `ok` is believed only when the file
   * is in the bucket; the file is deleted either way.
   */
  async reportBrowserTest({ result }: StorageBrowserBody, by: Change) {
    const row = await this.read('storage');
    assertIfMatch(by.ifMatch, row.version);
    this.inUse(row);
    const draft = draftOf(row);
    const steps = { ...stepsOf(row) };
    const age = Date.now() - (row.draft_tested_at?.getTime() ?? 0);
    if (!draft || !steps.browser_file || age > TEST_VALID_MS) {
      throw notReady('There is no test waiting for the browser. Start the test again.');
    }
    const target = await this.openDraft(row, draft);
    steps.browser = { status: 'failed', ...BROWSER_FAILURES[result] };
    try {
      const key = result === 'ok' ? await findTestFile(target, steps.browser_file) : null;
      if (key && (await readText(target, key)) === testContent(key)) steps.browser = PASSED;
    } catch (err) {
      steps.browser = stepOf(plainStorageError(err));
    } finally {
      await clearTestFiles(target).catch(() => undefined);
      target.close();
    }
    steps.browser_file = null;
    const { status } = steps.browser;
    const next = await this.storeTest(
      row,
      draft,
      by,
      steps,
      { browser: status },
      status !== 'passed',
    );
    return this.answer(next);
  }

  private async storeTest(
    row: SettingRow,
    draft: StorageSettings,
    by: Change,
    steps: TestSteps,
    detail: Record<string, unknown>,
    failed: boolean,
  ): Promise<SettingRow> {
    const passed =
      steps.server.status === 'passed' &&
      steps.browser.status === 'passed' &&
      (steps.files.status === 'passed' || steps.files.status === 'not_needed');
    // the hour counts from the start of the test, not from the browser's report
    const started = steps.browser.status === 'waiting';
    await operatorTx(this.db, async (trx) => {
      const stored = await trx.$executeRaw`
        update identity.service_setting
           set draft_tested_at = case when ${started} then now() else draft_tested_at end,
               draft_test_ok = ${passed}, draft_test_steps = ${JSON.stringify(steps)}::jsonb,
               version = version + 1
         where section = 'storage' and version = ${row.version}`;
      if (stored === 0) throw changedMeanwhile();
      await this.record(
        trx,
        'operator.settings.storage_tested',
        by,
        { provider: draft.provider, bucket: draft.bucket, ...detail },
        failed ? 'failed' : 'succeeded',
      );
    });
    return this.read('storage');
  }

  /** Step 3 with its result in words. */
  private async filesStep(
    inUse: InUse,
    target: S3StorageAdapter,
    where: string,
  ): Promise<FilesStep> {
    const failed = (code: string, message: string, counts: FilesResult = NO_FILES): FilesStep => ({
      status: 'failed',
      code,
      message,
      ...counts,
    });
    const from = await inUse.open();
    if (!from) {
      return failed(
        'files-not-compared',
        'The files cannot be compared: the key of the storage in use can no longer be read. Enter the key of that storage again first.',
      );
    }
    try {
      const counts = await checkFiles(from, target);
      return counts.missing > 0
        ? failed('files-missing', missingFiles(counts, where), counts)
        : { ...PASSED, ...counts };
    } catch (err) {
      return failed(
        'files-not-compared',
        `The files could not be compared with the storage in use. ${plainStorageError(err).message}`,
      );
    } finally {
      from.close();
    }
  }

  // ------------------------------------------------------------------------------------- the switch

  /** `POST /v1/operator/settings/storage/switch-on`: the tested draft becomes the storage of every file. */
  async switchOn({ code }: CodeOnlyBody, by: Change) {
    const row = await this.read('storage');
    assertIfMatch(by.ifMatch, row.version);
    const inUse = this.inUse(row);
    const draft = draftOf(row);
    if (!draft) throw notReady('There is no saved storage account to switch on. Save one first.');
    if (row.draft_test_ok !== true) {
      throw notReady('Test the account first: it can be switched on after every step passed.');
    }
    if (!this.testValidUntil(row)) {
      throw notReady('The test is more than an hour old. Test the account again.');
    }
    const secret = await this.secretKey(row, true);
    if (!secret) throw notReady(KEY_LOST);
    const sealed = await sealSettingSecrets(this.box, 'storage', { secret_access_key: secret });
    await this.change(
      'storage',
      'operator.settings.storage_switched_on',
      row,
      { ...by, code },
      { provider: draft.provider, bucket: draft.bucket },
      (trx) => trx.$executeRaw`
        update identity.service_setting
           set active = true, settings = draft_settings, secret_ciphertext = ${sealed},
               secret_hints = draft_secret_hints, draft_settings = null, draft_secret_ciphertext = null,
               draft_secret_hints = '{}'::jsonb, draft_tested_at = null, draft_test_ok = null,
               draft_test_error = null, draft_test_steps = null
         where section = 'storage'`,
      async () => {
        if (sameBucket(inUse.place, placeOf(draft, this.config))) return;
        await this.assertFilesThere(inUse, await this.openDraft(row, draft), NEW_STORAGE);
      },
    );
    return this.get();
  }

  /**
   * `POST /v1/operator/settings/storage/use-server`: back to the server's own bucket, when it works and the files are
   * there. The account that was in force is kept as a draft (unless another draft is waiting).
   */
  async useServer({ code }: CodeOnlyBody, by: Change) {
    const row = await this.read('storage');
    assertIfMatch(by.ifMatch, row.version);
    const inUse = this.inUse(row);
    if (!row.active) throw notReady("The server's storage is already in use.");
    const kept =
      row.draft_settings === null
        ? await sealSettingSecrets(
            this.box,
            'storage',
            await this.open('storage', row.secret_ciphertext),
            true,
          )
        : null;
    await this.change(
      'storage',
      'operator.settings.storage_switched_off',
      row,
      { ...by, code },
      {},
      async (trx) => {
        if (kept) {
          await trx.$executeRaw`
            update identity.service_setting
               set draft_settings = settings, draft_secret_ciphertext = ${kept},
                   draft_secret_hints = secret_hints
             where section = 'storage'`;
        }
        await trx.$executeRaw`
          update identity.service_setting
             set active = false, settings = '{}'::jsonb, secret_ciphertext = null, secret_hints = '{}'::jsonb
           where section = 'storage'`;
      },
      async () => {
        const server = openServerStorage(this.config)!;
        try {
          const broken = await checkServer(server);
          if (broken) throw notReady(`The server's own storage does not work. ${broken.message}`);
          if (!sameBucket(inUse.place, serverPlace(this.config)!)) {
            await this.assertFilesThere(inUse, server, "the server's storage");
          }
        } finally {
          server.close();
        }
      },
    );
    return this.get();
  }

  /** Step 3 right before a switch; closes `target`. */
  private async assertFilesThere(
    inUse: InUse,
    target: S3StorageAdapter,
    where: string,
  ): Promise<void> {
    try {
      const { status, message } = await this.filesStep(inUse, target, where);
      if (status === 'failed') throw notReady(message!);
    } finally {
      target.close();
    }
  }
}

async function browserLinks(target: S3StorageAdapter, key: string): Promise<BrowserTest> {
  const content = testContent(key);
  const link = { key, contentType: TEST_CONTENT_TYPE, ttlSeconds: BROWSER_LINKS_SECONDS };
  const upload = await target.presignUpload({ ...link, sizeBytes: Buffer.byteLength(content) });
  const download = await target.presignDownload({
    ...link,
    filename: 'storage-test.txt',
    disposition: 'inline',
  });
  return {
    upload_url: upload.url,
    upload_headers: upload.headers,
    download_url: download.url,
    content,
  };
}

/** The key of the browser's file (its folder is the year in which the test began). */
async function findTestFile(target: S3StorageAdapter, id: string): Promise<string | null> {
  const { files } = await target.list({ prefix: `tenants/${STORAGE_TEST_OWNER}/`, limit: 1000 });
  return files.find(({ key }) => parseObjectKey(key)?.objectId === id)?.key ?? null;
}
