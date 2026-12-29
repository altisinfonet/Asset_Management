import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/env.js';
import { createStandaloneSecretBox } from '../crypto/index.js';
import type { TenancyService } from '../tenancy/index.js';
import { sealSettingSecrets, type SettingSection } from './model.js';
import { ServiceSettings, SettingsUnreadableError } from './service-settings.js';

/** The settings in force (ED-101): what applies when they are set, not set, or cannot be read. */
const config = {
  NODE_ENV: 'test',
  APP_ROLE: 'worker',
  SERVICE_SETTINGS_REFRESH_SECONDS: 20,
  SUPPORT_EMAIL: 'server@example.com',
  SIGNUP_ENABLED: true,
  BILLING_SUPPLIER_LEGAL_NAME: 'Server Ltd',
  BILLING_SUPPLIER_ADDRESS: '1 Server Street',
} as AppConfig;
const key = () => ({ MASTER_KEY: randomBytes(32).toString('base64'), MASTER_KEY_ID: 'k1' });
const box = createStandaloneSecretBox({ ...config, ...key() });
const secret = randomBytes(12).toString('base64url');

interface Row {
  section: SettingSection;
  active: boolean;
  version: number;
  settings: object;
  secret_ciphertext: Uint8Array | null;
  draft_settings: object | null;
}
const row = (section: SettingSection, settings: object = {}, more: Partial<Row> = {}): Row => ({
  section,
  active: true,
  version: 1,
  settings,
  secret_ciphertext: null,
  draft_settings: null,
  ...more,
});
const EMAIL = {
  host: 'smtp.example.com',
  port: 587,
  security: 'starttls',
  username: 'mailer',
  from_name: 'Acme',
  from_email: 'a@example.com',
};

/** A pool that answers the rows of the moment, or fails. */
function pool() {
  const state = { rows: [] as unknown[], error: null as Error | null, reads: 0 };
  const db = {
    withPreTenantTx: (fn: (trx: unknown) => unknown) => {
      state.reads += 1;
      if (state.error) return Promise.reject(state.error);
      return Promise.resolve(fn({ $queryRaw: () => Promise.resolve(state.rows) }));
    },
    onModuleDestroy: () => Promise.resolve(),
  } as unknown as TenancyService;
  return { state, db };
}

const errors: string[] = [];
beforeEach(() => {
  errors.length = 0;
  vi.spyOn(Logger.prototype, 'error').mockImplementation((m: unknown) => {
    errors.push(String(m));
  });
});
const started: ServiceSettings[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of started.splice(0)) await s.onModuleDestroy();
});

async function start(
  rows: unknown[] | Error,
  opts: { reader?: boolean; config?: Partial<AppConfig> } = {},
) {
  const reader = pool();
  const runtime = pool();
  const target = opts.reader === false ? runtime : reader;
  if (rows instanceof Error) target.state.error = rows;
  else target.state.rows = rows;
  const settings = new ServiceSettings(
    { ...config, ...opts.config },
    box,
    runtime.db,
    opts.reader === false ? null : reader.db,
  );
  started.push(settings);
  await settings.onModuleInit();
  return { settings, reader: reader.state, runtime: runtime.state };
}

describe('nothing is set', () => {
  it("leaves the server's values in force", async () => {
    const { settings } = await start([row('email', {}, { active: false })]);
    expect(settings.supportEmail).toBe('server@example.com');
    expect(settings.signupEnabled).toBe(true);
    expect(settings.company).toEqual({
      legal_name: 'Server Ltd',
      address: '1 Server Street',
      gstin: null,
      cin: null,
      state_code: null,
    });
    expect(settings.oidc('google')).toBe('server');
    expect(settings.logo).toBeNull();
    expect(settings.emailFromConsole).toBe(false);
    await expect(settings.emailAccount()).resolves.toBe('server');
    expect(errors).toEqual([]);
  });

  it('does not read at all when it is switched off (tests)', async () => {
    const { settings, reader } = await start([row('general', { signup: 'off' })], {
      config: { SERVICE_SETTINGS_REFRESH_SECONDS: 0 },
    });
    expect(reader.reads).toBe(0);
    expect(settings.signupEnabled).toBe(true);
  });
});

describe('values of the console', () => {
  it('replace the server value by value, the company as a whole', async () => {
    const company = {
      legal_name: 'Console Ltd',
      address: '2 Console Road',
      gstin: null,
      cin: 'U72300WB2013PTC194891',
      state_code: '27',
    };
    const { settings } = await start([row('general', { signup: 'off', company })]);
    expect(settings.signupEnabled).toBe(false);
    expect(settings.company).toEqual(company);
    expect(settings.supportEmail).toBe('server@example.com');
    expect(settings.oidc('microsoft')).toBe('server');
  });

  it('are taken over at the next read, and unchanged ones are not decrypted again', async () => {
    const sealed = await sealSettingSecrets(box, 'email', { password: secret });
    const decrypt = vi.spyOn(box, 'decrypt');
    const { settings, reader } = await start([row('email', EMAIL, { secret_ciphertext: sealed })]);
    expect(await settings.emailAccount()).toMatchObject({ ...EMAIL, password: secret });
    await settings.refresh();
    expect(decrypt).toHaveBeenCalledTimes(1);
    const before = await settings.emailAccount();
    reader.rows = [
      row('email', { ...EMAIL, port: 465 }, { secret_ciphertext: sealed, version: 2 }),
    ];
    await settings.refresh();
    const after = await settings.emailAccount();
    expect(after).toMatchObject({ port: 465 });
    expect(after).not.toMatchObject({
      fingerprint: (before as { fingerprint: string }).fingerprint,
    });
  });
});

describe('values that cannot be read', () => {
  const down = new Error('connect ECONNREFUSED');

  it('stay as they were read last, with an error in the log', async () => {
    const { settings, reader } = await start([row('general', { support_email: 'c@example.com' })]);
    reader.error = down;
    await settings.refresh();
    await settings.refresh();
    expect(settings.supportEmail).toBe('c@example.com');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('ECONNREFUSED');
  });

  it('never read: the process starts, but mail and invoices wait, and recover by themselves', async () => {
    const { settings, reader } = await start(down);
    await expect(settings.emailAccount()).rejects.toThrow(SettingsUnreadableError);
    expect(() => settings.company).toThrow(SettingsUnreadableError);
    expect(settings.signupEnabled).toBe(false);
    expect(settings.oidc('google')).toBeNull();
    expect(settings.supportEmail).toBe('server@example.com');
    reader.error = null;
    await expect(settings.emailAccount()).resolves.toBe('server');
    expect(settings.company.legal_name).toBe('Server Ltd');
  });

  it("a password of another master key: no mail, never through the server's account", async () => {
    const other = createStandaloneSecretBox({ ...config, ...key() });
    const sealed = await sealSettingSecrets(other, 'email', { password: secret });
    const { settings } = await start([row('email', EMAIL, { secret_ciphertext: sealed })]);
    await expect(settings.emailAccount()).rejects.toThrow(SettingsUnreadableError);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('do not decrypt');
    expect(errors.join()).not.toContain(secret);
  });

  it('a draft moved over the account in force does not decrypt', async () => {
    const draft = await sealSettingSecrets(box, 'email', { password: secret }, true);
    const { settings } = await start([row('email', EMAIL, { secret_ciphertext: draft })]);
    await expect(settings.emailAccount()).rejects.toThrow(SettingsUnreadableError);
  });

  it('a client secret that does not decrypt takes only its own button away', async () => {
    const { settings } = await start([
      row(
        'general',
        { support_email: 'c@example.com', google: { client_id: 'client' } },
        { secret_ciphertext: new Uint8Array([1, 2, 3]) },
      ),
    ]);
    expect(settings.oidc('google')).toBeNull();
    expect(settings.oidc('microsoft')).toBe('server');
    expect(settings.supportEmail).toBe('c@example.com');
    expect(settings.company.legal_name).toBe('Server Ltd');
  });

  it('a process without the operator connection notices, and says so once', async () => {
    const { settings } = await start([{ section: 'email' }], { reader: false });
    await expect(settings.emailAccount()).rejects.toThrow(SettingsUnreadableError);
    expect(settings.emailFromConsole).toBe(true);
    expect(settings.company.legal_name).toBe('Server Ltd');
    await settings.refresh();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('OPERATOR_DATABASE_URL');
  });

  it('a process without the operator connection works as before when nothing is switched on', async () => {
    const { settings } = await start([], { reader: false });
    await expect(settings.emailAccount()).resolves.toBe('server');
    expect(errors).toEqual([]);
  });
});

describe('the file storage (ED-102)', () => {
  const S3 = { provider: 's3', bucket: 'acme-files', access_key_id: 'key', region: 'ap-south-1' };
  const origin = 'https://acme-files.s3.ap-south-1.amazonaws.com';
  const own = {
    S3_ENDPOINT: 'https://files.example.com',
    S3_BUCKET: 'server-files',
    S3_FORCE_PATH_STYLE: true,
  } as Partial<AppConfig>;
  const sealed = (draft = false, from = box) =>
    sealSettingSecrets(from, 'storage', { secret_access_key: secret }, draft);

  it("is the server's until an account is switched on; a saved draft is allowed at once", async () => {
    const { settings, reader } = await start([row('storage', {}, { active: false })], {
      config: own,
    });
    await expect(settings.storageAccount()).resolves.toBe('server');
    expect(settings.fileOrigins).toEqual(['https://files.example.com']);

    const draft = { active: false, version: 2, draft_settings: S3 };
    reader.rows = [row('storage', {}, draft)];
    await settings.refresh();
    await expect(settings.storageAccount()).resolves.toBe('server');
    expect(settings.storageFromConsole).toBe(false);
    expect(settings.fileOrigins).toEqual(['https://files.example.com', origin]);

    reader.rows = [
      row('storage', S3, { version: 3, secret_ciphertext: await sealed(), draft_settings: S3 }),
    ];
    await settings.refresh();
    expect(await settings.storageAccount()).toMatchObject({
      settings: S3,
      secretAccessKey: secret,
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
    });
    expect(settings.fileOrigins).toEqual(['https://files.example.com', origin]);
  });

  it("a key that cannot be read is an error, never the server's bucket; its address stays allowed", async () => {
    const other = createStandaloneSecretBox({ ...config, ...key() });
    for (const secret_ciphertext of [await sealed(false, other), await sealed(true), null]) {
      const { settings } = await start([row('storage', S3, { secret_ciphertext })], {
        config: own,
      });
      await expect(settings.storageAccount()).rejects.toThrow(SettingsUnreadableError);
      expect(settings.storageFromConsole).toBe(true);
      expect(settings.fileOrigins).toEqual(['https://files.example.com', origin]);
    }
    expect(errors.join()).not.toContain(secret);
  });

  it('an unknown state is said, not guessed', async () => {
    const down = await start(new Error('connect ECONNREFUSED'), { config: own });
    await expect(down.settings.storageAccount()).rejects.toThrow(SettingsUnreadableError);
    expect(down.settings.fileOrigins).toBeNull();
    const without = await start([{ section: 'storage' }], { reader: false, config: own });
    await expect(without.settings.storageAccount()).rejects.toThrow(SettingsUnreadableError);
    expect(without.settings.fileOrigins).toBeNull();
    const unused = await start([], { reader: false, config: own });
    await expect(unused.settings.storageAccount()).resolves.toBe('server');
    expect(unused.settings.fileOrigins).toEqual(['https://files.example.com']);
  });
});
