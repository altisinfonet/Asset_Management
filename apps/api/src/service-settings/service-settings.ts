import { createHash } from 'node:crypto';
import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type AppConfig, settingsRefreshSeconds, signupEnabled } from '../config/env.js';
import type { SecretBox } from '../ports/index.js';
import type { TenancyService, Tx } from '../tenancy/index.js';
import {
  type BrandingSettings,
  type CompanyDetails,
  type EmailSettings,
  type GeneralSettings,
  type ImageRef,
  openSettingSecrets,
  type SettingSection,
} from './model.js';
import {
  serverFileOrigin,
  type StorageAccount,
  storageAddress,
  type StorageSettings,
} from './storage-account.js';

/** The first read may not hold a starting process longer than this (the database may be down). */
const FIRST_READ_MS = 8_000;
/** The same failure is logged at most this often. */
const LOG_EVERY_MS = 5 * 60_000;
/** Images no longer in force that were asked for (old mails, open pages): a few are kept in memory. */
const OLD_IMAGES_KEPT = 8;

export interface StoredImage extends ImageRef {
  bytes: Uint8Array;
}

/** A mail account set in the console, with its password: for the mail transport only, never logged. */
export interface EmailAccount extends EmailSettings {
  password: string | null;
  /** Changes with any of its values: the transport reconnects. */
  fingerprint: string;
}

/** What applies for one tab: the server's environment, the console's values, or values that cannot be read. */
type InForce<T> = { from: 'server' } | { from: 'console'; value: T } | { from: 'unreadable' };

type OidcKeys = { clientId: string; clientSecret: string; tenant?: string };
type OidcSource = InForce<OidcKeys>;

interface Snapshot {
  versions: string;
  general: InForce<GeneralSettings>;
  google: OidcSource;
  microsoft: OidcSource;
  branding: InForce<{
    logo: StoredImage | null;
    favicon: ImageRef | null;
    touchIcon: ImageRef | null;
  }>;
  email: InForce<EmailAccount>;
  storage: InForce<StorageAccount>;
  /**
   * Where browsers may load files from besides the server's own storage: the account in force and the saved draft.
   * null: this process does not know (yet).
   */
  storageOrigins: string[] | null;
}

const SERVER: { from: 'server' } = { from: 'server' };
const UNREADABLE: { from: 'unreadable' } = { from: 'unreadable' };
const all = (state: { from: 'server' } | { from: 'unreadable' }): Snapshot => ({
  versions: '',
  general: state,
  google: state,
  microsoft: state,
  branding: state,
  email: state,
  storage: state,
  storageOrigins: state.from === 'server' ? [] : null,
});

/** A setting the operator made cannot be read here, and using the server's value instead would be wrong. */
export class SettingsUnreadableError extends Error {
  constructor(readonly what: string) {
    super(
      `${what} is set in the operator console but this process cannot read it (see the ServiceSettings errors in its log)`,
    );
    this.name = 'SettingsUnreadableError';
  }
}

interface Row {
  section: SettingSection;
  active: boolean;
  version: number;
  settings: Record<string, unknown>;
  secret_ciphertext: Uint8Array | null;
  draft_settings: Record<string, unknown> | null;
}

/**
 * The operator's settings in force (ED-101), the ONE place every module asks for a value the console can override.
 *
 * Each process (api, worker, scheduler) keeps them in memory and reads the four rows again every
 * `SERVICE_SETTINGS_REFRESH_SECONDS` (20), so a change made in the console applies everywhere within that time, with no
 * restart; the api that made it applies it at once ({@link refresh}). They are read on the operator role's connection
 * (`OPERATOR_DATABASE_URL`, one connection per process): the roles that serve customers never see a ciphertext.
 *
 * When they cannot be read:
 *  - the process always starts, and errors are logged (never a value);
 *  - values read earlier stay in force until the next successful read;
 *  - a tab that is switched on but was never read, or whose secrets do not decrypt, is UNREADABLE, and what depends on
 *    it stops instead of using the server's value: mail waits in its queue, an invoice is not issued with the wrong
 *    company, a sign-in button is not offered, sign-up is closed, a file is not stored in or read from the wrong bucket. Only the support address and the logo fall back.
 *  - a process without `OPERATOR_DATABASE_URL` asks, as the runtime role, WHICH tabs are switched on; if none is, the
 *    server's environment applies as before.
 */
export class ServiceSettings implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ServiceSettings.name);
  private snapshot: Snapshot;
  private loaded = false;
  private timer?: NodeJS.Timeout;
  private reading: Promise<void> | null = null;
  private readonly logged = new Map<string, number>();
  private readonly oldImages = new Map<string, StoredImage>();

  /** `reader`: the operator role's pool, or null; `runtime`: the runtime role's (which tabs are on, nothing else). */
  constructor(
    private readonly config: AppConfig,
    private readonly box: SecretBox,
    private readonly runtime: Pick<TenancyService, 'withPreTenantTx'>,
    private readonly reader: Pick<TenancyService, 'withPreTenantTx' | 'onModuleDestroy'> | null,
  ) {
    this.snapshot = all(this.enabled ? UNREADABLE : SERVER);
    if (!this.enabled) this.loaded = true;
  }

  private get enabled(): boolean {
    return settingsRefreshSeconds(this.config) > 0 && this.config.APP_ROLE !== 'migrate';
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      this.refresh(),
      new Promise<void>((resolve) => (timeout = setTimeout(resolve, FIRST_READ_MS))),
    ]);
    clearTimeout(timeout);
    this.timer = setInterval(() => void this.refresh(), settingsRefreshSeconds(this.config) * 1000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.reader?.onModuleDestroy();
  }

  /** Reads the settings again; never throws. Called by the timer, and by the console after a change. */
  async refresh(): Promise<void> {
    if (!this.enabled) return;
    // a read that began before the caller's change may not have seen it: wait for it, then read again
    while (this.reading) await this.reading;
    this.reading = this.read()
      .then((next) => {
        this.snapshot = next;
        this.loaded = true;
        this.logged.delete('read');
      })
      .catch((err: unknown) => {
        this.logOnce(
          'read',
          `the operator's settings could not be read, ${this.loaded ? 'the last ones read stay in force' : 'mail, invoices and files wait until they can be'}: ${messageOf(err)}`,
        );
      })
      .finally(() => {
        this.reading = null;
      });
    await this.reading;
  }

  /** A process that started while the database was down: one more try before a caller is refused. */
  async ensureLoaded(): Promise<void> {
    if (!this.loaded) await this.refresh();
  }

  // ----------------------------------------------------------------------------------- the values in force

  /** Where a Contact support message goes, and the address the apps and mails show. */
  get supportEmail(): string {
    return this.general?.support_email || this.config.SUPPORT_EMAIL;
  }

  /** Public sign-up is open. Closed while the setting cannot be read. */
  get signupEnabled(): boolean {
    if (this.snapshot.general.from === 'unreadable') return false;
    const set = this.general?.signup;
    return set ? set === 'on' : signupEnabled(this.config);
  }

  /** Our company as printed on the documents issued from now on: the console's details as a whole, or the server's. */
  get company(): CompanyDetails {
    if (this.snapshot.general.from === 'unreadable') {
      throw new SettingsUnreadableError('The company of the invoices');
    }
    return (
      this.general?.company ?? {
        legal_name: this.config.BILLING_SUPPLIER_LEGAL_NAME,
        address: this.config.BILLING_SUPPLIER_ADDRESS,
        gstin: this.config.BILLING_SUPPLIER_GSTIN ?? null,
        cin: this.config.BILLING_SUPPLIER_CIN ?? null,
        state_code: this.config.BILLING_SUPPLIER_STATE_CODE ?? null,
      }
    );
  }

  /** The keys of a sign-in provider set in the console; `server`: use the environment's; null: do not offer it. */
  oidc(provider: 'google' | 'microsoft'): OidcKeys | 'server' | null {
    const source = this.snapshot[provider];
    if (source.from === 'server') return 'server';
    return source.from === 'console' ? source.value : null;
  }

  /** The mail account of the console; `server`: the environment's `SMTP_URL`. Throws when it cannot be read. */
  async emailAccount(): Promise<EmailAccount | 'server'> {
    await this.ensureLoaded();
    const { email } = this.snapshot;
    if (email.from === 'unreadable') throw new SettingsUnreadableError('The mail account');
    return email.from === 'console' ? email.value : 'server';
  }

  /** Whether mail goes out through the console's account (or would, could it be read). */
  get emailFromConsole(): boolean {
    return this.snapshot.email.from !== 'server';
  }

  /**
   * The storage account of the console (ED-102); `server`: the environment's `S3_*` or local directory. Throws when it
   * cannot be read: files in two places would be worse than an upload that fails.
   */
  async storageAccount(): Promise<StorageAccount | 'server'> {
    await this.ensureLoaded();
    const { storage } = this.snapshot;
    if (storage.from === 'unreadable') throw new SettingsUnreadableError('The file storage');
    return storage.from === 'console' ? storage.value : 'server';
  }

  /** Whether files are in the console's bucket (or would be, could its account be read). */
  get storageFromConsole(): boolean {
    return this.snapshot.storage.from !== 'server';
  }

  /**
   * The addresses browsers load files from, for the web server's security policy: the server's own storage, the one in
   * force, and the draft from the moment it is saved. null: not known to this process now (the policy stays as it is).
   */
  get fileOrigins(): string[] | null {
    const { storageOrigins } = this.snapshot;
    if (!storageOrigins) return null;
    const server = serverFileOrigin(this.config);
    return [...new Set([...(server ? [server] : []), ...storageOrigins])];
  }

  /** The logo in force with its bytes (mails, invoices); null: none was uploaded, or it cannot be read. */
  get logo(): StoredImage | null {
    return this.snapshot.branding.from === 'console' ? this.snapshot.branding.value.logo : null;
  }

  get touchIcon(): ImageRef | null {
    return this.snapshot.branding.from === 'console'
      ? this.snapshot.branding.value.touchIcon
      : null;
  }
  get favicon(): ImageRef | null {
    return this.snapshot.branding.from === 'console' ? this.snapshot.branding.value.favicon : null;
  }

  imageInMemory(id: string): boolean {
    return this.logo?.id === id || this.oldImages.has(id);
  }

  /** An image by its id, in force or not (an old mail, an issued invoice); null: there is none. */
  async image(id: string): Promise<StoredImage | null> {
    if (this.logo?.id === id) return this.logo;
    const kept = this.oldImages.get(id);
    if (kept) return kept;
    if (!this.reader) return null;
    const found = await this.reader.withPreTenantTx((trx) => imageOf(trx, id));
    if (found) {
      this.oldImages.set(id, found);
      if (this.oldImages.size > OLD_IMAGES_KEPT) {
        this.oldImages.delete(this.oldImages.keys().next().value!);
      }
    }
    return found;
  }

  private get general(): GeneralSettings | null {
    return this.snapshot.general.from === 'console' ? this.snapshot.general.value : null;
  }

  // ----------------------------------------------------------------------------------- reading

  private async read(): Promise<Snapshot> {
    if (!this.reader) return this.readWithoutReader();
    const rows = await this.reader.withPreTenantTx(
      (trx) => trx.$queryRaw<Row[]>`
        select section, active, version, settings, secret_ciphertext, draft_settings
          from identity.service_setting order by section`,
    );
    const versions = rows.map((r) => `${r.section}:${r.version}`).join();
    // nothing changed, and nothing to try again
    if (this.loaded && versions === this.snapshot.versions && !this.hasUnreadable()) {
      return this.snapshot;
    }
    const of = (section: SettingSection) => rows.find((r) => r.section === section && r.active);
    const [general, branding, email] = [of('general'), of('branding'), of('email')];
    const storage = of('storage');
    const next: Snapshot = { ...all(SERVER), versions };
    if (general) {
      const settings = general.settings as GeneralSettings;
      next.general = { from: 'console', value: settings };
      if (settings.google || settings.microsoft) {
        const secrets = await this.secretsOf(general);
        const keys = (p: 'google' | 'microsoft'): OidcSource => {
          const id = settings[p]?.client_id;
          if (!id) return SERVER;
          const secret = secrets?.[p];
          if (!secret) return UNREADABLE;
          return {
            from: 'console',
            value: {
              clientId: id,
              clientSecret: secret,
              ...(p === 'microsoft' && settings.microsoft
                ? { tenant: settings.microsoft.tenant }
                : {}),
            },
          };
        };
        next.google = keys('google');
        next.microsoft = keys('microsoft');
      }
    }
    if (branding) {
      const settings = branding.settings as BrandingSettings;
      const logo = settings.logo
        ? this.logo?.id === settings.logo.id
          ? this.logo
          : await this.reader.withPreTenantTx((trx) => imageOf(trx, settings.logo!.id))
        : null;
      next.branding = {
        from: 'console',
        value: { logo, favicon: settings.favicon ?? null, touchIcon: settings.touch_icon ?? null },
      };
    }
    if (email) {
      const settings = email.settings as unknown as EmailSettings;
      const secrets = settings.username ? await this.secretsOf(email) : {};
      next.email =
        !secrets || (settings.username && !secrets.password)
          ? UNREADABLE
          : {
              from: 'console',
              value: {
                ...settings,
                password: secrets.password ?? null,
                fingerprint: createHash('sha256')
                  .update(JSON.stringify(settings))
                  .update(email.secret_ciphertext ?? '')
                  .digest('hex'),
              },
            };
    }
    if (storage) next.storage = await this.storageOf(storage);
    // the address of an account whose key cannot be read is known all the same
    next.storageOrigins = [
      storage?.settings,
      rows.find((r) => r.section === 'storage')?.draft_settings,
    ].flatMap((s) => {
      try {
        return s ? [storageAddress(s as unknown as StorageSettings, this.config).origin] : [];
      } catch {
        return [];
      }
    });
    return next;
  }

  private async storageOf(row: Row): Promise<InForce<StorageAccount>> {
    const secret = (await this.secretsOf(row))?.secret_access_key;
    if (!secret) return UNREADABLE;
    return {
      from: 'console',
      value: {
        settings: row.settings as unknown as StorageSettings,
        secretAccessKey: secret,
        fingerprint: createHash('sha256')
          .update(JSON.stringify(row.settings))
          .update(row.secret_ciphertext ?? '')
          .digest('hex'),
      },
    };
  }

  private hasUnreadable(): boolean {
    const s = this.snapshot;
    return [s.google, s.microsoft, s.email, s.storage].some((x) => x.from === 'unreadable');
  }

  private async secretsOf(row: Row): Promise<Record<string, string> | null> {
    try {
      if (!row.secret_ciphertext) throw new Error('it is empty');
      const secrets = await openSettingSecrets(this.box, row.section, row.secret_ciphertext);
      this.logged.delete(`secret:${row.section}`);
      return secrets;
    } catch (err) {
      this.logOnce(
        `secret:${row.section}`,
        `the secrets of the ${row.section} settings do not decrypt (was MASTER_KEY changed? enter them again in the operator console): ${messageOf(err)}`,
      );
      return null;
    }
  }

  /** No operator connection on this process: the server's environment, unless the console has a tab switched on. */
  private async readWithoutReader(): Promise<Snapshot> {
    const rows = await this.runtime.withPreTenantTx(
      (trx) => trx.$queryRaw<Array<{ section: SettingSection }>>`
        select section from identity.service_setting where active`,
    );
    if (rows.length === 0) return all(SERVER);
    this.logOnce(
      'reader',
      `settings are switched on in the operator console (${rows.map((r) => r.section).join(', ')}) but this process has no OPERATOR_DATABASE_URL to read them with`,
    );
    const on = (s: SettingSection) => (rows.some((r) => r.section === s) ? UNREADABLE : SERVER);
    return {
      versions: '',
      general: on('general'),
      google: on('general'),
      microsoft: on('general'),
      branding: on('branding'),
      email: on('email'),
      storage: on('storage'),
      storageOrigins: on('storage') === SERVER ? [] : null,
    };
  }

  private logOnce(key: string, message: string): void {
    const now = Date.now();
    if (now - (this.logged.get(key) ?? -Infinity) < LOG_EVERY_MS) return;
    this.logged.set(key, now);
    this.logger.error(message);
  }
}

async function imageOf(trx: Tx, id: string): Promise<StoredImage | null> {
  const rows = await trx.$queryRaw<StoredImage[]>`
    select id, width, height, bytes from identity.service_image where id = ${id}`;
  return rows[0] ?? null;
}

/** The error's own text, cut short: database and decryption errors name no value. */
const messageOf = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 300);
