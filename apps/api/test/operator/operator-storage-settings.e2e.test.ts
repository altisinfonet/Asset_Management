import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createServiceStorage } from '../../src/platform/index.js';
import {
  ServiceSettings,
  settingsReader,
  SettingsUnreadableError,
} from '../../src/service-settings/index.js';
import { newObjectKey, type S3StorageAdapter } from '../../src/storage/index.js';
import { Client, env, newTenancy, testPorts } from '../auth/support.js';
import { signedInOperator } from '../billing/support.js';
import { drainJobs, type FilesHarness, startFilesApp, uploadFile } from '../files/support.js';
import { createTenant, seedBasics, type TenantFixture } from '../registry/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { png } from '../support/file-fixtures.js';
import {
  emptyBucket,
  SECOND_REGION,
  storageKey,
  storageServers,
  wrongSecret,
} from '../support/storage-servers.js';
import { alone, owner, reset, SettingsPage, WAIT_FOR_THE_OTHER_MS } from './settings-support.js';

/**
 * The Storage tab of the operator console (ED-102) against two real S3 servers: the server's own bucket is on the
 * first, the operator's new one on the second. The test plays the operator's browser and the developer who copies.
 */
const OURS = 'e2e-storage-ours';
const NEW = 'e2e-storage-new';
const HOUR_AGO = "now() - interval '61 minutes'";

describe.skipIf(!storageServers)('the Storage tab of the operator console', () => {
  const { first, second } = storageServers ?? { first: '', second: '' };
  const account = {
    provider: 's3',
    bucket: NEW,
    region: SECOND_REGION,
    access_key_id: storageKey.id,
  };
  const withKey = { ...account, secret_key: storageKey.secret };
  const serverEnv = {
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: first,
    S3_BUCKET: OURS,
    S3_ACCESS_KEY_ID: storageKey.id,
    S3_SECRET_ACCESS_KEY: storageKey.secret,
    STORAGE_R2_ENDPOINT_BASE: first,
    STORAGE_S3_ENDPOINT_BASE: second,
    OPERATOR_DATABASE_URL: env.operatorUrl ?? '',
    SERVICE_SETTINGS_REFRESH_SECONDS: '1',
  };
  let h: FilesHarness;
  let page: SettingsPage;
  let tenant: TenantFixture;
  let asset: string;
  let ours: S3StorageAdapter;
  let theirs: S3StorageAdapter;
  let done: () => Promise<void>;
  const logs: string[] = [];

  beforeAll(async () => {
    done = await alone();
    await reset();
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => {
        logs.push(String(chunk));
        return true;
      }) as typeof stream.write);
    }
    ours = await emptyBucket('first', OURS);
    h = await startFilesApp({
      driver: 's3',
      fromSettings: true,
      extra: { ...serverEnv, LOG_LEVEL: 'info' },
    });
    const { op, creds } = await signedInOperator(h.app, 'storage');
    page = new SettingsPage(op, creds);
    const tenancy = newTenancy();
    tenant = await createTenant(h.app, tenancy, 'storage');
    await tenancy.onModuleDestroy();
    const { category } = await seedBasics(tenant.admin);
    const made = await tenant.admin.post('/v1/assets', { category_id: category.id, name: 'Drill' });
    asset = made.body.id;
  }, WAIT_FOR_THE_OTHER_MS);

  beforeEach(async () => {
    await reset();
    await settings().refresh();
    ours.close();
    theirs?.close();
    ours = await emptyBucket('first', OURS);
    theirs = await emptyBucket('second', NEW);
  });

  afterAll(async () => {
    await reset();
    await h?.close();
    ours?.close();
    theirs?.close();
    vi.restoreAllMocks();
    await done?.();
  });

  const settings = () => h.app.get(ServiceSettings, { strict: false });
  const origins = async () =>
    (await new Client(h.app).get('/v1/public/settings')).body.file_origins as string[];
  const keysOf = async (store: S3StorageAdapter) =>
    (await store.list({ prefix: 'tenants/', limit: 1000 })).files.map((f) => f.key);

  /** The developer's copy (runbooks/move-files.md). */
  async function copy(from: S3StorageAdapter, to: S3StorageAdapter) {
    for (const key of await keysOf(from)) {
      const chunks: Buffer[] = [];
      for await (const chunk of await from.read(key)) chunks.push(Buffer.from(chunk as Uint8Array));
      const { contentType } = (await from.head(key))!;
      await to.write(key, Buffer.concat(chunks), { contentType: contentType! });
    }
  }

  async function photo() {
    const body = await png(640, 480);
    const owned = { entity_type: 'asset', entity_id: asset };
    const file = { filename: 'front.png', content_type: 'image/png', body, kind: 'photo' };
    const { id, key } = await uploadFile(h, tenant.admin, tenant.tenantId, owned, file);
    await drainJobs(h);
    return { id, key, body };
  }
  const attachment = async (id: string) =>
    (await tenant.admin.get(`/v1/attachments/${id}`)).body as {
      download_url: string;
      thumbnail_url: string;
    };
  const read = async (url: string) => {
    const res = await fetch(url);
    return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
  };

  interface BrowserTest {
    upload_url: string;
    upload_headers: Record<string, string>;
    download_url: string;
    content: string;
  }
  /** The operator's browser does the second step, and says how it went. */
  async function browser({ upload_url, upload_headers, download_url, content }: BrowserTest) {
    const put = await fetch(upload_url, { method: 'PUT', headers: upload_headers, body: content });
    expect(put.status).toBe(200);
    const got = await fetch(download_url);
    expect(await got.text()).toBe(content);
    return report('ok');
  }
  const report = async (result: string) =>
    page.send('POST', 'storage/test/browser', { result }, await page.etag('storage'));

  const save = async (draft: object = withKey) => {
    const saved = await page.change('PUT', 'storage', draft);
    expect(saved.status, saved.raw).toBe(200);
    return saved;
  };
  async function passTest() {
    const tested = await page.test('storage');
    expect(tested.body.draft.steps.server, tested.raw).toMatchObject({ status: 'passed' });
    const reported = await browser(tested.body.browser_test);
    expect(reported.body.can_switch_on, reported.raw).toBe(true);
    return reported;
  }
  async function switchOn(draft: object = withKey) {
    await save(draft);
    await passTest();
    const on = await page.change('POST', 'storage/switch-on');
    expect(on.status, on.raw).toBe(200);
    return on;
  }

  it('moves every file: saved, copied, tested, switched on; files are readable before and after', async () => {
    const old = await photo();
    const before = await attachment(old.id);
    expect(new URL(before.download_url).origin).toBe(first);
    expect((await read(before.download_url)).body.equals(old.body)).toBe(true);
    expect(await origins()).toEqual([first]);

    const start = await page.get('storage');
    expect(start.headers['cache-control']).toBe('no-store');
    expect(start.body).toMatchObject({
      source: 'server',
      read_only: false,
      in_force: null,
      key_readable: true,
      server: { provider: 'other', bucket: OURS, address: first },
      draft: null,
      can_switch_on: false,
      browser_test: null,
      updated_by: null,
    });
    expect(JSON.parse(start.body.cors_rule)[0].AllowedOrigins).toEqual(['http://web.test']);

    const saved = await save();
    const secret_key = { set: true, last4: storageKey.secret.slice(-4) };
    const waiting = { status: 'waiting', code: null, message: null };
    const shown = { ...account, account_id: null, jurisdiction: null, secret_key, address: second };
    expect(saved.body.source).toBe('server');
    expect(saved.body.draft).toEqual({
      ...shown,
      same_bucket: false,
      tested_at: null,
      steps: { server: waiting, browser: waiting, files: { ...waiting, checked: 0, missing: 0 } },
    });
    // browsers may reach it from now on: the test in the browser needs that
    expect(await origins()).toEqual([first, second]);
    // ... and nothing is stored there yet
    expect(new URL((await attachment(old.id)).download_url).origin).toBe(first);

    // before the copy: refused, with the number
    const early = await page.test('storage');
    expect(early.body.draft.steps).toMatchObject({
      server: { status: 'passed' },
      browser: { status: 'waiting' },
      files: { status: 'failed', code: 'files-missing', checked: 2, missing: 2 },
    });
    const reported = await browser(early.body.browser_test);
    expect(reported.body.draft.steps.browser.status).toBe('passed');
    expect(reported.body.can_switch_on).toBe(false);
    expect((await page.change('POST', 'storage/switch-on')).status).toBe(409);

    await copy(ours, theirs);
    const { body } = await passTest();
    expect(body.draft.steps.files).toMatchObject({ status: 'passed', checked: 2, missing: 0 });
    const on = await page.change('POST', 'storage/switch-on');
    expect(on.status, on.raw).toBe(200);
    expect(on.body).toMatchObject({
      source: 'console',
      in_force: shown,
      draft: null,
      can_switch_on: false,
    });

    // the photo and its small picture, from the new storage
    const after = await attachment(old.id);
    expect(new URL(after.download_url).origin).toBe(second);
    expect((await read(after.download_url)).body.equals(old.body)).toBe(true);
    expect((await read(after.thumbnail_url)).status).toBe(200);
    // a link signed before the switch still opens
    expect((await read(before.download_url)).status).toBe(200);
    expect(await origins()).toEqual([first, second]);

    const fresh = await photo();
    expect(await theirs.head(fresh.key)).not.toBeNull();
    expect(await ours.head(fresh.key)).toBeNull();
    // our test files are gone
    expect(await keysOf(theirs)).toHaveLength(4);
  }, 60_000);

  it('says how many of the checked files are missing', async () => {
    const some = randomUUID();
    await Promise.all(
      Array.from({ length: 230 }, () =>
        ours.write(newObjectKey(some), Buffer.from('file'), { contentType: 'text/plain' }),
      ),
    );
    await save();
    const { files } = (await page.test('storage')).body.draft.steps;
    expect(files).toEqual({
      status: 'failed',
      code: 'files-missing',
      message: '200 of 200 checked files are missing in the new storage.',
      checked: 200,
      missing: 200,
    });
  }, 60_000);

  it('looks for the files again at the switch, and does not take an old test', async () => {
    const { key } = await photo();
    await copy(ours, theirs);
    await save();
    await passTest();

    await theirs.delete(key);
    const refused = await page.change('POST', 'storage/switch-on');
    expect(refused).toMatchObject({
      status: 409,
      body: {
        code: 'settings-not-ready',
        detail: '1 of 2 checked files is missing in the new storage.',
      },
    });
    expect((await page.get('storage')).body.source).toBe('server');
    await copy(ours, theirs);

    await owner(
      `update identity.service_setting set draft_tested_at = ${HOUR_AGO} where section = 'storage'`,
    );
    expect((await page.get('storage')).body).toMatchObject({
      can_switch_on: false,
      test_valid_until: null,
    });
    const old = await page.change('POST', 'storage/switch-on');
    expect(old.status).toBe(409);
    expect(old.body.detail).toContain('more than an hour old');
  });

  it('needs the step of the browser, and does not believe an "ok" without the file', async () => {
    await save();
    expect((await report('ok')).status).toBe(409);
    const tested = await page.test('storage');
    expect(tested.body.can_switch_on).toBe(false);
    expect((await page.change('POST', 'storage/switch-on')).status).toBe(409);

    const lied = await report('ok');
    expect(lied.body.draft.steps.browser).toMatchObject({
      status: 'failed',
      code: 'not-confirmed',
    });
    await page.test('storage');
    const blocked = await report('upload-failed');
    expect(blocked.body.draft.steps.browser).toMatchObject({
      status: 'failed',
      code: 'upload-blocked',
    });
    expect(blocked.body.draft.steps.browser.message).toContain('CORS');
    expect(blocked.body.can_switch_on).toBe(false);
    expect((await report('ok')).status).toBe(409);
    expect((await page.change('POST', 'storage/switch-on')).status).toBe(409);
  });

  it('says what is wrong with the account, without its key', async () => {
    const secret = wrongSecret();
    await save({ ...account, secret_key: secret });
    const wrong = await page.test('storage');
    expect(wrong.status).toBe(200);
    expect(wrong.body.browser_test).toBeNull();
    expect(wrong.body.draft.steps.server).toMatchObject({ status: 'failed', code: 'wrong-key' });
    expect(wrong.raw).not.toContain(secret);

    await save({ ...withKey, bucket: 'e2e-storage-does-not-exist' });
    const missing = (await page.test('storage')).body.draft.steps.server;
    expect(missing).toMatchObject({ status: 'failed', code: 'no-bucket' });

    // the key goes only where it was entered for
    const moved = await page.change('PUT', 'storage', account);
    expect(moved).toMatchObject({ status: 422, body: { errors: [{ pointer: '/secret_key' }] } });
  });

  it('another key of the same bucket needs no files', async () => {
    await photo();
    const r2 = {
      provider: 'r2',
      bucket: OURS,
      account_id: 'ab'.repeat(16),
      jurisdiction: 'default',
      access_key_id: storageKey.id,
      secret_key: storageKey.secret,
    };
    expect((await save(r2)).body.draft).toMatchObject({ same_bucket: true, region: null });
    const { body } = await passTest();
    expect(body.draft.steps.files.status).toBe('not_needed');
    const on = await page.change('POST', 'storage/switch-on');
    expect(on.body).toMatchObject({ source: 'console', in_force: { provider: 'r2' } });
  });

  it('goes back to the storage of the server only when the files are there', async () => {
    await switchOn();
    const { id, body } = await photo();
    const refused = await page.change('POST', 'storage/use-server');
    expect(refused).toMatchObject({
      status: 409,
      body: { detail: "2 of 2 checked files are missing in the server's storage." },
    });
    expect((await page.get('storage')).body.source).toBe('console');

    await copy(theirs, ours);
    const back = await page.change('POST', 'storage/use-server');
    expect(back.status, back.raw).toBe(200);
    expect(back.body).toMatchObject({
      source: 'server',
      in_force: null,
      can_switch_on: false,
      draft: { ...account, secret_key: { set: true }, tested_at: null },
    });
    const { download_url } = await attachment(id);
    expect(new URL(download_url).origin).toBe(first);
    expect((await read(download_url)).body.equals(body)).toBe(true);
    // the kept account still has its key
    expect((await page.test('storage')).body.draft.steps.server.status).toBe('passed');
  });

  it('with a lost key files wait, never in the bucket of the server, until the key is entered again', async () => {
    await switchOn();
    const { id, body } = await photo();
    await owner(
      `update identity.service_setting
          set secret_ciphertext = '\\x00', version = version + 1 where section = 'storage'`,
    );
    await settings().refresh();

    const shown = await page.get('storage');
    expect(shown.body).toMatchObject({ source: 'console', key_readable: false });
    // both addresses stay allowed: only the key is lost
    expect(await origins()).toEqual([first, second]);
    const upload = await tenant.admin.post('/v1/attachments', {
      entity_type: 'asset',
      entity_id: asset,
      kind: 'photo',
      filename: 'late.png',
      content_type: 'image/png',
      size_bytes: 10,
    });
    expect(upload).toMatchObject({ status: 503, body: { code: 'unavailable' } });
    expect(upload.headers['retry-after']).toBe('60');
    expect(upload.raw).not.toContain('decrypt');
    expect(await keysOf(ours)).toEqual([]);

    // the way back is refused: the files cannot be compared
    const back = await page.change('POST', 'storage/use-server');
    expect(back.status).toBe(409);
    expect(back.body.detail).toContain('can no longer be read');

    // the key alone is not kept, and typed again it repairs the account: the same bucket, so no files to move
    expect((await page.change('PUT', 'storage', account)).status).toBe(422);
    const { in_force } = (await switchOn()).body;
    expect(in_force.bucket).toBe(NEW);
    expect((await page.get('storage')).body.key_readable).toBe(true);
    expect((await read((await attachment(id)).download_url)).body.equals(body)).toBe(true);
  });

  it('every other process follows without a restart', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      APP_ROLE: 'worker',
      DATABASE_URL: env.databaseUrl!,
      ...serverEnv,
    });
    const tenancy = newTenancy();
    const reader = new ServiceSettings(
      config,
      testPorts.secretBox,
      tenancy,
      settingsReader(config),
    );
    const blind = new ServiceSettings(config, testPorts.secretBox, tenancy, null);
    await reader.onModuleInit();
    const worker = createServiceStorage(reader, config);
    const write = async (store = worker) => {
      const key = newObjectKey(tenant.tenantId);
      await store.write(key, Buffer.from('export'), { contentType: 'text/plain' });
      return key;
    };
    try {
      expect(await ours.head(await write())).not.toBeNull();
      await copy(ours, theirs);
      await switchOn();
      await vi.waitFor(() => expect(reader.storageFromConsole).toBe(true), { timeout: 5_000 });
      const key = await write();
      expect(await theirs.head(key)).not.toBeNull();
      expect(await ours.head(key)).toBeNull();

      // one that may not read the account does not use the wrong bucket
      const count = (await keysOf(ours)).length;
      const other = createServiceStorage(blind, config);
      await blind.refresh();
      await expect(write(other)).rejects.toThrow(SettingsUnreadableError);
      expect(await keysOf(ours)).toHaveLength(count);
      other.close();
    } finally {
      worker.close();
      await reader.onModuleDestroy();
      await blind.onModuleDestroy();
      await tenancy.onModuleDestroy();
    }
  });

  it('a change needs the version that was seen and a code', async () => {
    const etag = await page.etag('storage');
    const code = await page.code();
    expect((await page.send('PUT', 'storage', { ...withKey, code }, null)).status).toBe(428);
    const noCode = await page.send('PUT', 'storage', { ...withKey, code: '000000' }, etag);
    expect(noCode.status).toBe(422);
    await save();
    const late = await page.send('PUT', 'storage', { ...withKey, code: await page.code() }, etag);
    expect(late.status).toBe(412);
    const typed = await page.change('PUT', 'storage', {
      ...withKey,
      endpoint: 'https://a.example',
    });
    expect(typed.status).toBe(422);
  });

  it('a server that keeps files on its own disk shows it, and changes nothing', async () => {
    const local = await startFilesApp({
      fromSettings: true,
      extra: { ...serverEnv, STORAGE_DRIVER: 'local' },
    });
    try {
      const { op, creds } = await signedInOperator(local.app, 'disk');
      const disk = new SettingsPage(op, creds);
      expect((await disk.get('storage')).body).toMatchObject({
        source: 'server',
        read_only: true,
        server: { provider: 'local', bucket: null },
      });
      const refused = await disk.change('PUT', 'storage', withKey);
      expect(refused).toMatchObject({ status: 409, body: { code: 'settings-not-ready' } });
      expect((await disk.test('storage')).status).toBe(409);
      expect((await disk.change('POST', 'storage/switch-on')).status).toBe(409);
      expect((await disk.change('POST', 'storage/use-server')).status).toBe(409);
    } finally {
      await local.close();
    }
  });

  it('writes each step to the audit log; the key is in no answer, record or log', async () => {
    const seen = [(await save()).raw, (await page.test('storage')).raw];
    seen.push((await report('download-failed')).raw);
    seen.push((await switchOn()).raw);
    seen.push((await page.change('POST', 'storage/use-server')).raw);
    const audit = await page.op.get('/v1/operator/audit-events?limit=20');
    const mine = (audit.body.data as Array<Record<string, unknown>>)
      .filter((e) => String(e.action).startsWith('operator.settings.storage'))
      .slice(0, 8)
      .map(({ action, outcome, detail }) => ({ action, outcome, detail }));
    const where = { provider: 's3', bucket: NEW };
    const tested = (outcome: string, detail: object) => ({
      action: 'operator.settings.storage_tested',
      outcome,
      detail: { ...where, ...detail },
    });
    const server = { server: 'passed', files: 'passed', checked: 0, missing: 0 };
    expect(mine).toEqual([
      { action: 'operator.settings.storage_switched_off', outcome: 'succeeded', detail: {} },
      { action: 'operator.settings.storage_switched_on', outcome: 'succeeded', detail: where },
      tested('succeeded', { browser: 'passed' }),
      tested('succeeded', server),
      {
        action: 'operator.settings.storage_saved',
        outcome: 'succeeded',
        detail: { changed: ['secret_key'] },
      },
      tested('failed', { browser: 'failed' }),
      tested('succeeded', server),
      {
        action: 'operator.settings.storage_saved',
        outcome: 'succeeded',
        detail: { changed: ['provider', 'bucket', 'access_key_id', 'region', 'secret_key'] },
      },
    ]);

    const stored = await owner(
      `select settings::text, draft_settings::text, secret_hints::text, draft_secret_hints::text,
              draft_test_steps::text from identity.service_setting where section = 'storage'`,
    );
    expect(logs.length).toBeGreaterThan(0);
    const everywhere = [...seen, audit.raw, logs.join(''), JSON.stringify(stored)].join('\n');
    expect(everywhere).not.toContain(storageKey.secret);
    // the signed links are only in the answer of the test
    expect([audit.raw, logs.join(''), JSON.stringify(stored)].join('')).not.toContain('X-Amz-');
  });

  it('answers as the contract says', () => {
    expect(contractViolations()).toEqual([]);
  });
});
