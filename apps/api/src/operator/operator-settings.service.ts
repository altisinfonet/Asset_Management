import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Inject, Injectable } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, signupEnabled } from '../config/env.js';
import {
  ConsoleSmtpTransport,
  hostRefused,
  renderTemplate,
  SmtpDeliveryError,
} from '../mail/index.js';
import { OutboundPolicy } from '../outbound/index.js';
import { ApiProblem, assertIfMatch, type IfMatch, problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import {
  type BrandingSettings,
  type EmailSettings,
  type GeneralSettings,
  type ImageKind,
  imagePath,
  type ImageRef,
  ImageRefused,
  openSettingSecrets,
  prepareImage,
  sealSettingSecrets,
  ServiceSettings,
  type SettingSecrets,
  type SettingSection,
} from '../service-settings/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import type { OperatorAuditAction } from './operator-actions.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import { type CodeAction, OperatorPaymentsService } from './operator-payments.service.js';
import type {
  CodeOnlyBody,
  EmailDraftBody,
  GeneralSettingsBody,
  ImageUploadBody,
} from './operator-settings.schemas.js';

type Hints = Record<string, string | null>;

interface Row {
  active: boolean;
  settings: Record<string, unknown>;
  secret_ciphertext: Uint8Array | null;
  secret_hints: Hints;
  draft_settings: EmailSettings | null;
  draft_secret_ciphertext: Uint8Array | null;
  draft_secret_hints: Hints;
  draft_tested_at: Date | null;
  draft_test_ok: boolean | null;
  draft_test_error: string | null;
  version: number;
  updated_at: Date;
  updated_by: string | null;
}

/** A tab as answered, with the version for its `ETag`. */
export interface Versioned<T> {
  version: number;
  body: T;
}

/** Who makes a change, and the version they saw. */
export interface Change {
  ifMatch: IfMatch;
  operator: OperatorContext;
  client: ClientInfo;
}

/**
 * The last 4 characters of a stored secret, so the operator can tell which one it is; null (only "set") for a short
 * one, of which 4 characters would give too much away.
 */
export const secretHint = (secret: string): string | null =>
  secret.length >= 12 ? secret.slice(-4) : null;

const secretDto = (hints: Hints, name: string) => ({
  set: name in hints,
  last4: hints[name] ?? null,
});

const notReady = (detail: string) => new ApiProblem({ code: 'settings-not-ready', detail });
const changedMeanwhile = () =>
  problem.preconditionFailed('The settings have changed meanwhile. Re-read them and retry.');

/**
 * The operator console's Settings (ED-101): Email, Branding and General, on the operator role's pool. What is set here
 * takes the place of the server's environment, in every process within `SERVICE_SETTINGS_REFRESH_SECONDS` and in this
 * one at once ({@link ServiceSettings}).
 *
 * Every change needs the version the operator saw (`If-Match`) and their authenticator code again (wrong codes count
 * like failed sign-ins), and is in the operator audit log with the NAMES of the changed fields. Secrets are encrypted
 * with the secret box, bound to their tab, and never answered: "set" and the last 4 characters.
 *
 * A mail account is a draft until a test email went through it, unchanged since: a typing mistake can never cut the
 * product (sign-up links, password resets) off from its mail.
 */
@Injectable()
export class OperatorSettingsService {
  private readonly policy: OutboundPolicy;

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly payments: OperatorPaymentsService,
    private readonly audit: OperatorAuditService,
    private readonly inForce: ServiceSettings,
  ) {
    this.policy = new OutboundPolicy(config.OUTBOUND_PRIVATE_ALLOWLIST);
  }

  // ------------------------------------------------------------------------------------- shared

  private async row(trx: Tx, section: SettingSection, lock = false): Promise<Row> {
    const [row] = await trx.$queryRaw<Row[]>`
      select active, settings, secret_ciphertext, secret_hints, draft_settings, draft_secret_ciphertext,
             draft_secret_hints, draft_tested_at, draft_test_ok, draft_test_error, version, updated_at, updated_by
        from identity.service_setting where section = ${section}
        ${lock ? Prisma.sql`for update` : Prisma.empty}`;
    if (!row) throw new Error(`identity.service_setting has no row ${section}`);
    return row;
  }

  private read(section: SettingSection): Promise<Row> {
    return operatorTx(this.db, (trx) => this.row(trx, section));
  }

  /**
   * One change of a tab the caller read as `seen`: the version is checked before the code is asked (a code works
   * once), and again on the locked row before `apply` writes. The change, its audit entry and the new version commit
   * together; then this process applies it.
   */
  private async change(
    section: SettingSection,
    action: CodeAction & OperatorAuditAction,
    seen: Row,
    by: Change & { code: string },
    detail: Record<string, unknown>,
    apply: (trx: Tx) => Promise<unknown>,
  ): Promise<void> {
    assertIfMatch(by.ifMatch, seen.version);
    await this.payments.assertCode(by.operator, by.code, action, by.client, null);
    await operatorTx(this.db, async (trx) => {
      if ((await this.row(trx, section, true)).version !== seen.version) throw changedMeanwhile();
      await apply(trx);
      await trx.$executeRaw`
        update identity.service_setting
           set version = version + 1, updated_at = now(), updated_by = ${by.operator.email}
         where section = ${section}`;
      await this.record(trx, action, by, detail);
    });
    await this.inForce.refresh();
  }

  private record(
    trx: Tx,
    action: OperatorAuditAction,
    by: Change,
    detail: Record<string, unknown>,
    outcome: 'succeeded' | 'failed' = 'succeeded',
  ): Promise<void> {
    return this.audit.record(
      {
        action,
        outcome,
        operatorId: by.operator.operatorId,
        subject: null,
        tenantId: null,
        client: { ip: by.client.ip, userAgent: by.client.userAgent },
        detail,
      },
      trx,
    );
  }

  /** The stored secrets of a row, to keep the ones not typed again. A change of the master key loses them: `{}`. */
  private async open(
    section: SettingSection,
    ciphertext: Uint8Array | null,
    draft = false,
  ): Promise<SettingSecrets> {
    if (!ciphertext) return {};
    return openSettingSecrets(this.box, section, ciphertext, draft).catch(() => ({}));
  }

  // ------------------------------------------------------------------------------------- email

  /** `GET /v1/operator/settings/email`. */
  async email(operator: OperatorContext) {
    const row = await this.read('email');
    return { version: row.version, body: this.emailDto(row, operator) };
  }

  private emailDto(row: Row, operator: OperatorContext) {
    const account = (s: EmailSettings, hints: Hints) => ({
      host: s.host,
      port: s.port,
      security: s.security,
      username: s.username,
      password: secretDto(hints, 'password'),
      from_name: s.from_name,
      from_email: s.from_email,
    });
    const draft = row.draft_settings;
    return {
      source: row.active ? ('console' as const) : ('server' as const),
      in_force: row.active
        ? account(row.settings as unknown as EmailSettings, row.secret_hints)
        : null,
      server: this.serverMail(),
      draft: draft
        ? {
            ...account(draft, row.draft_secret_hints),
            last_test: row.draft_tested_at
              ? {
                  at: row.draft_tested_at.toISOString(),
                  ok: row.draft_test_ok === true,
                  error: row.draft_test_error,
                }
              : null,
          }
        : null,
      can_switch_on: draft !== null && row.draft_test_ok === true,
      test_recipient: operator.email,
      updated_at: row.updated_by ? row.updated_at.toISOString() : null,
      updated_by: row.updated_by,
    };
  }

  /** The server's own account, without its user name and password. */
  private serverMail(): { host: string | null; from: string } {
    const url = this.config.SMTP_URL;
    return {
      host: url && URL.canParse(url) ? new URL(url).host || null : null,
      from: this.config.MAIL_FROM,
    };
  }

  /** `PUT /v1/operator/settings/email`: saves the draft; nothing is sent through it until it is switched on. */
  async saveEmailDraft(body: EmailDraftBody, by: Change) {
    const row = await this.read('email');
    assertIfMatch(by.ifMatch, row.version);
    await this.assertHostAllowed(body.host, body.port);
    // the account the operator is editing: the draft, else the one in force
    const draft = row.draft_settings !== null;
    const base =
      row.draft_settings ?? (row.active ? (row.settings as unknown as EmailSettings) : null);
    const { code, password: typed, ...settings } = body;
    if (typed !== undefined && !settings.username) {
      throw problem.validation([
        { pointer: '/username', code: 'required', message: 'Enter the user name of the password.' },
      ]);
    }
    let password = typed ?? null;
    if (settings.username && !password) {
      // a stored password only ever goes to the server and user it was entered for: whoever is at the console cannot
      // read it by pointing the account at a server of their own
      const same = base?.host === settings.host && base.username === settings.username;
      if (same) {
        const ciphertext = draft ? row.draft_secret_ciphertext : row.secret_ciphertext;
        password = (await this.open('email', ciphertext, draft)).password ?? null;
      }
      if (!password) {
        throw problem.validation([
          {
            pointer: '/password',
            code: 'required',
            message: same
              ? 'Enter the password: there is no stored one that can be read.'
              : 'Enter the password: it is asked again when the host or the user name changes.',
          },
        ]);
      }
    }
    const names = ['host', 'port', 'security', 'username', 'from_name', 'from_email'] as const;
    const changed: string[] = names.filter((k) => settings[k] !== base?.[k]);
    if (typed !== undefined) changed.push('password');
    const sealed = await sealSettingSecrets(this.box, 'email', password ? { password } : {}, true);
    const hints: Hints = password ? { password: secretHint(password) } : {};
    await this.change(
      'email',
      'operator.settings.email_saved',
      row,
      { ...by, code },
      { changed },
      (trx) => trx.$executeRaw`
        update identity.service_setting
           set draft_settings = ${JSON.stringify(settings)}::jsonb, draft_secret_ciphertext = ${sealed},
               draft_secret_hints = ${JSON.stringify(hints)}::jsonb,
               draft_tested_at = null, draft_test_ok = null, draft_test_error = null
         where section = 'email'`,
    );
    return this.email(by.operator);
  }

  /** A name that resolves into a private network is refused when it is saved; every connection checks it again. */
  private async assertHostAllowed(host: string, port: number): Promise<void> {
    let refused = hostRefused(host, port, this.policy);
    if (isIP(host) === 0 && !this.policy.hostAllowed(new URL(`smtp://${host}:${port}`))) {
      // a name that does not resolve is not refused here: the test email says so
      const addresses = await Promise.race([
        lookup(host, { all: true }).catch(() => []),
        new Promise<[]>((resolve) => setTimeout(() => resolve([]), 5_000).unref()),
      ]);
      refused = addresses.some((a) => !this.policy.addressAllowed(a.address));
    }
    if (refused) {
      throw problem.validation([
        {
          pointer: '/host',
          code: 'blocked-address',
          message:
            'This host is on a private or reserved network. The server will not connect to it.',
        },
      ]);
    }
  }

  /**
   * `POST /v1/operator/settings/email/test`: one email through the draft, to the operator's own address. It changes no
   * setting, so no code is asked; the result counts only for the draft it was made with.
   */
  async testEmail(by: Change) {
    const row = await this.read('email');
    assertIfMatch(by.ifMatch, row.version);
    const draft = row.draft_settings;
    if (!draft) throw notReady('There is no saved mail account to test. Save one first.');
    const error = await this.sendTest(draft, row.draft_secret_ciphertext, by.operator.email);
    await operatorTx(this.db, async (trx) => {
      const stored = await trx.$executeRaw`
        update identity.service_setting
           set draft_tested_at = now(), draft_test_ok = ${error === null}, draft_test_error = ${error},
               version = version + 1
         where section = 'email' and version = ${row.version}`;
      if (stored === 0) throw changedMeanwhile();
      await this.record(
        trx,
        'operator.settings.email_tested',
        by,
        { host: draft.host, ...(error ? { reason: 'not-sent' } : {}) },
        error ? 'failed' : 'succeeded',
      );
    });
    return this.email(by.operator);
  }

  /** Null: the mail server took the email; else why not, in plain words. */
  private async sendTest(
    draft: EmailSettings,
    ciphertext: Uint8Array | null,
    to: string,
  ): Promise<string | null> {
    const { password } = await this.open('email', ciphertext, true);
    if (draft.username && !password) {
      return 'The stored password can no longer be read. Enter it again and save.';
    }
    const transport = new ConsoleSmtpTransport(
      { ...draft, password: password ?? null, fingerprint: '' },
      this.policy,
    );
    const mail = renderTemplate('notification.message', undefined, {
      title: 'Test email from the operator console',
      body: `This email was sent through ${draft.host} to check the mail settings. If you can read it, they work: go back to Settings > Email in the operator console and switch them on.`,
    });
    const { logo } = this.inForce;
    try {
      await transport.deliver({
        from: '',
        to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(logo ? { logo } : {}),
      });
      return null;
    } catch (err) {
      const plain =
        err instanceof SmtpDeliveryError ? err.plain : 'The test email could not be sent.';
      return plain.slice(0, 300);
    } finally {
      transport.close();
    }
  }

  /** `POST /v1/operator/settings/email/switch-on`: the tested draft becomes the account of all outgoing mail. */
  async switchEmailOn({ code }: CodeOnlyBody, by: Change) {
    const row = await this.read('email');
    assertIfMatch(by.ifMatch, row.version);
    const draft = row.draft_settings;
    if (!draft) throw notReady('There is no saved mail account to switch on. Save one first.');
    if (row.draft_test_ok !== true) {
      throw notReady(
        'Send a test email first: only an account that passed its test can be switched on.',
      );
    }
    const secrets = await this.open('email', row.draft_secret_ciphertext, true);
    if (draft.username && !secrets.password) {
      throw notReady('The stored password can no longer be read. Enter it again, save and test.');
    }
    const sealed = await sealSettingSecrets(this.box, 'email', secrets);
    await this.change(
      'email',
      'operator.settings.email_switched_on',
      row,
      { ...by, code },
      { host: draft.host },
      (trx) => trx.$executeRaw`
        update identity.service_setting
           set active = true, settings = draft_settings, secret_ciphertext = ${sealed},
               secret_hints = draft_secret_hints, draft_settings = null, draft_secret_ciphertext = null,
               draft_secret_hints = '{}'::jsonb, draft_tested_at = null, draft_test_ok = null,
               draft_test_error = null
         where section = 'email'`,
    );
    return this.email(by.operator);
  }

  /**
   * `POST /v1/operator/settings/email/use-server`: back to the server's account. The one that was in force is kept as
   * a draft (unless another draft is waiting), so it can be tested and switched on again.
   */
  async useServerEmail({ code }: CodeOnlyBody, by: Change) {
    const row = await this.read('email');
    assertIfMatch(by.ifMatch, row.version);
    if (!row.active) throw notReady("The server's mail settings are already in use.");
    const kept =
      row.draft_settings === null
        ? await sealSettingSecrets(
            this.box,
            'email',
            await this.open('email', row.secret_ciphertext),
            true,
          )
        : null;
    await this.change(
      'email',
      'operator.settings.email_switched_off',
      row,
      { ...by, code },
      {},
      async (trx) => {
        if (kept) {
          await trx.$executeRaw`
            update identity.service_setting
               set draft_settings = settings, draft_secret_ciphertext = ${kept},
                   draft_secret_hints = secret_hints
             where section = 'email'`;
        }
        await trx.$executeRaw`
          update identity.service_setting
             set active = false, settings = '{}'::jsonb, secret_ciphertext = null, secret_hints = '{}'::jsonb
           where section = 'email'`;
      },
    );
    return this.email(by.operator);
  }

  // ------------------------------------------------------------------------------------- branding

  /** `GET /v1/operator/settings/branding`. */
  async branding() {
    const row = await this.read('branding');
    const { logo, favicon } = row.settings as BrandingSettings;
    const dto = (image: ImageRef | null | undefined) =>
      image ? { url: imagePath(image.id), width: image.width, height: image.height } : null;
    return {
      version: row.version,
      body: {
        logo: dto(logo),
        favicon: dto(favicon),
        updated_at: row.updated_by ? row.updated_at.toISOString() : null,
        updated_by: row.updated_by,
      },
    };
  }

  /** `PUT /v1/operator/settings/branding/{kind}`: a new logo or favicon, checked and encoded again. */
  async setImage(kind: ImageKind, body: ImageUploadBody, by: Change) {
    const row = await this.read('branding');
    assertIfMatch(by.ifMatch, row.version);
    const image = await prepareImage(
      kind,
      new Uint8Array(Buffer.from(body.data_base64, 'base64')),
      body.content_type,
    ).catch((err: unknown) => {
      if (!(err instanceof ImageRefused)) throw err;
      throw problem.validation([{ pointer: '/data_base64', code: err.code, message: err.message }]);
    });
    const ref: ImageRef = { id: image.id, width: image.width, height: image.height };
    await this.change(
      'branding',
      'operator.settings.branding_updated',
      row,
      { ...by, code: body.code },
      { changed: [kind], image: image.id },
      async (trx) => {
        await trx.$executeRaw`
          insert into identity.service_image (id, kind, content_type, width, height, bytes, created_by)
          values (${image.id}, ${kind}, ${image.contentType}, ${image.width}, ${image.height}, ${image.bytes},
                  ${by.operator.email})
          on conflict (id) do nothing`;
        await this.writeBranding(trx, { ...row.settings, [kind]: ref });
      },
    );
    return this.branding();
  }

  /** `POST /v1/operator/settings/branding/{kind}/use-default`: the product's own mark again. */
  async useDefaultImage(kind: ImageKind, { code }: CodeOnlyBody, by: Change) {
    const row = await this.read('branding');
    await this.change(
      'branding',
      'operator.settings.branding_updated',
      row,
      { ...by, code },
      { changed: [kind], image: null },
      (trx) => this.writeBranding(trx, { ...row.settings, [kind]: null }),
    );
    return this.branding();
  }

  private async writeBranding(trx: Tx, settings: BrandingSettings): Promise<void> {
    await trx.$executeRaw`
      update identity.service_setting
         set settings = ${JSON.stringify(settings)}::jsonb, active = ${Boolean(settings.logo || settings.favicon)}
       where section = 'branding'`;
  }

  // ------------------------------------------------------------------------------------- general

  /** `GET /v1/operator/settings/general`. */
  async general() {
    const row = await this.read('general');
    return { version: row.version, body: this.generalDto(row) };
  }

  private generalDto(row: Row) {
    const s = row.settings as GeneralSettings;
    const c = this.config;
    const callback = (p: string) => `${c.WEB_BASE_URL.replace(/\/+$/, '')}/auth/callback/${p}/`;
    return {
      support_email: s.support_email ?? null,
      signup: s.signup ?? ('server' as const),
      company: s.company ?? null,
      google: s.google
        ? { client_id: s.google.client_id, client_secret: secretDto(row.secret_hints, 'google') }
        : null,
      microsoft: s.microsoft
        ? {
            client_id: s.microsoft.client_id,
            client_secret: secretDto(row.secret_hints, 'microsoft'),
            tenant: s.microsoft.tenant,
          }
        : null,
      // what applies where nothing is set above (no secret among them)
      server: {
        support_email: c.SUPPORT_EMAIL,
        signup: signupEnabled(c),
        company: {
          legal_name: c.BILLING_SUPPLIER_LEGAL_NAME,
          address: c.BILLING_SUPPLIER_ADDRESS,
          gstin: c.BILLING_SUPPLIER_GSTIN ?? null,
          state_code: c.BILLING_SUPPLIER_STATE_CODE ?? null,
        },
        google: Boolean(
          c.GOOGLE_OIDC_CLIENT_ID &&
          (c.GOOGLE_OIDC_CLIENT_SECRET || c.GOOGLE_OIDC_CLIENT_SECRET_FILE),
        ),
        microsoft: Boolean(
          c.MICROSOFT_OIDC_CLIENT_ID &&
          (c.MICROSOFT_OIDC_CLIENT_SECRET || c.MICROSOFT_OIDC_CLIENT_SECRET_FILE),
        ),
      },
      redirect_uris: { google: callback('google'), microsoft: callback('microsoft') },
      updated_at: row.updated_by ? row.updated_at.toISOString() : null,
      updated_by: row.updated_by,
    };
  }

  /** `PUT /v1/operator/settings/general`: the whole tab; null (or `server`) leaves the server's value in force. */
  async saveGeneral(body: GeneralSettingsBody, by: Change) {
    const row = await this.read('general');
    assertIfMatch(by.ifMatch, row.version);
    const before = row.settings as GeneralSettings;
    const stored = await this.open('general', row.secret_ciphertext);
    const secrets: SettingSecrets = {};
    const errors: Array<{ pointer: string; code: string; message: string }> = [];
    const typed: string[] = [];
    for (const p of ['google', 'microsoft'] as const) {
      const next = body[p];
      if (!next) continue;
      // like the mail password: a secret belongs to the client id it was entered with
      const kept = before[p]?.client_id === next.client_id ? stored[p] : undefined;
      const secret = next.client_secret ?? kept;
      if (secret) secrets[p] = secret;
      else {
        errors.push({
          pointer: `/${p}/client_secret`,
          code: 'required',
          message: 'Enter the client secret: it is asked again when the client ID changes.',
        });
      }
      if (next.client_secret) typed.push(`${p}.client_secret`);
    }
    if (errors.length > 0) throw problem.validation(errors);
    const next: GeneralSettings = {
      support_email: body.support_email,
      signup: body.signup === 'server' ? null : body.signup,
      company: body.company,
      google: body.google ? { client_id: body.google.client_id } : null,
      microsoft: body.microsoft
        ? { client_id: body.microsoft.client_id, tenant: body.microsoft.tenant }
        : null,
    };
    const [was, will] = [flatGeneral(before), flatGeneral(next)];
    const changed = [...Object.keys(will).filter((k) => was[k] !== will[k]), ...typed];
    const sealed =
      Object.keys(secrets).length > 0
        ? await sealSettingSecrets(this.box, 'general', secrets)
        : null;
    const hints: Hints = Object.fromEntries(
      Object.entries(secrets).map(([k, v]) => [k, secretHint(v)]),
    );
    const active = Object.values(next).some((v) => v !== null);
    await this.change(
      'general',
      'operator.settings.general_updated',
      row,
      { ...by, code: body.code },
      // whether anybody can sign up is worth seeing in the log at a glance; the rest only by its name
      { changed, ...(changed.includes('signup') ? { signup: body.signup } : {}) },
      (trx) => trx.$executeRaw`
        update identity.service_setting
           set settings = ${JSON.stringify(next)}::jsonb, active = ${active}, secret_ciphertext = ${sealed},
               secret_hints = ${JSON.stringify(hints)}::jsonb
         where section = 'general'`,
    );
    return this.general();
  }
}

/** The fields of the General tab by the names the audit log uses; nothing set is null. */
const flatGeneral = (s: GeneralSettings): Record<string, string | null> => ({
  support_email: s.support_email ?? null,
  signup: s.signup ?? null,
  'company.legal_name': s.company?.legal_name ?? null,
  'company.address': s.company?.address ?? null,
  'company.gstin': s.company?.gstin ?? null,
  'company.state_code': s.company?.state_code ?? null,
  'google.client_id': s.google?.client_id ?? null,
  'microsoft.client_id': s.microsoft?.client_id ?? null,
  'microsoft.tenant': s.microsoft?.tenant ?? null,
});
