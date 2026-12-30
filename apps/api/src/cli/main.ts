import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';
import { bootstrapTenant } from '../bootstrap/bootstrap-tenant.js';
import { loadConfig, planReminderDays } from '../config/env.js';
import { createStandaloneSecretBox } from '../crypto/index.js';
import { auditRoles, ensurePartitions, schemaLint, withOwnerClient } from '../db/maintenance.js';
import { parseApiLimitSetting, PasswordService, setTenantApiLimit } from '../auth/index.js';
import {
  createOperatorAccount,
  disableOperatorAccount,
  type IssuedOperatorCredentials,
  listOperatorAccounts,
  type OperatorAccountDeps,
  resetOperatorAccount,
} from '../operator/index.js';
import { IdentityDb } from '../identity/index.js';
import { parseExpiryAlertSettings, runExpiryAlerts } from '../licenses/index.js';
import { PgOutboxPublisher } from '../outbox/index.js';
import {
  dropExpiredPartitions,
  erasePerson,
  purgeExpiredAuditEntries,
  purgeExpiredBillingRecords,
  purgeExpiredRecords,
  purgeTenant,
  recordRetentionOf,
  type RetentionActor,
  RetentionRefusedError,
} from '../retention/index.js';
import { exportTenantArchive, TenantArchiveRefusedError } from '../data-export/index.js';
import { seedDemoData } from '../seed/seed.js';
import { getVersionInfo } from '../version.js';
import { createServiceStorage, type ServiceStorageAdapter } from '../platform/index.js';
import { TenancyService, tenantToday } from '../tenancy/index.js';
import { lastFour, runContractCheck, sealSecrets } from '../billing/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { readSecret } from '../crypto/index.js';
import {
  renderTemplate,
  ServiceMailTransport,
  SmtpMailTransport,
  UnconfiguredMailTransport,
} from '../mail/index.js';
import { OutboundPolicy } from '../outbound/index.js';
import {
  ServiceSettings,
  settingsReader,
  SettingsUnreadableError,
} from '../service-settings/index.js';
import {
  DEFAULT_REVIEW_SLUG,
  ensureReviewTenant,
  renderReviewSheet,
  reviewSheetLabels,
  ReviewTenantRefusedError,
} from '../app-review/index.js';
import {
  DEFAULT_SALES_SLUG,
  ensureSalesTenant,
  SalesDemoRefusedError,
} from '../sales-demo/index.js';
import { writeFile } from 'node:fs/promises';

const USAGE = `usage: cli <command> [options]

  tenant:create --name <name> --admin-email <email> [--admin-name <name>] [--slug <slug>] [--country IN] [--currency INR]
      Bootstrap a tenant (idempotent per slug). Uses DATABASE_URL (runtime role) and IDENTITY_DATABASE_URL
      (the sign-in role app_identity: the owner's email lookup and invitation token; ED-61). The country (default IN)
      sets the currency (unless --currency), the first day of the week and the financial year start (ED-86).
  tenant:mfa-policy --slug <slug> --mode off|admins|all
      Who must enrol in MFA (settings.mfa_required): nobody, administrators (roles holding * or user:manage), everyone.
  tenant:api-limit --slug <slug> --per-minute <n>|unlimited|default [--note <text>]
      The organisation's own API rate limit (M5-API-02, ED-75): requests per minute for all its API keys together,
      \`unlimited\`, or \`default\` (back to RATE_LIMIT_PER_MINUTE). The api applies it within 30 s. Recorded in the
      operator audit. Uses MIGRATOR_DATABASE_URL.
  seed
      Create the demo tenants Acme and Globex with demo logins (idempotent; refuses NODE_ENV=production). Uses
      DATABASE_URL and IDENTITY_DATABASE_URL.
  operator:create --email <email> --name <name>
      Create an operator account of the operator console (M4-TOPS-01, ED-58): a generated password and a TOTP
      secret, printed ONCE. The only way an operator account comes to exist. Uses MIGRATOR_DATABASE_URL (owner)
      and the api's master key (MASTER_KEY_FILE / MASTER_KEY), which encrypts the TOTP secret.
  operator:reset --email <email>
      New password and new TOTP secret (lost phone, leaked password); ends the operator's sessions. Same variables.
  operator:disable --email <email>
      The operator can no longer sign in; ends the sessions. Uses MIGRATOR_DATABASE_URL.
  operator:list
      The operator accounts (email, name, status, last sign-in). Uses MIGRATOR_DATABASE_URL.
  schema:lint
      Run app.schema_lint() and the role audit; exit 1 on any violation. Uses MIGRATOR_DATABASE_URL.
  db:ensure-partitions [--months 12]
      Create audit_log partitions for the next N months. Uses MIGRATOR_DATABASE_URL.
  tenant:purge --slug <slug> --confirm <slug>
      Offboarding purge (M4-DB-02, ED-62): deletes EVERY row and stored file of one SUSPENDED organisation (an active
      one is refused; suspend it in the operator console first), its sign-ins, its directory row. Cannot be undone.
      Recorded in the operator audit, with a tombstone (identity.tenant_tombstone: hashes and dates, no personal data).
      Its payment records (subscriptions, payments, refunds) are kept without the payer's personal data, with the
      invoices and credit notes, for 8 financial years (ED-112; retention:run deletes them then).
      Refused while the organisation is on legal hold (ED-94). A cancelled organisation is purged by the scheduler
      after its window; this is for doing it by hand. Uses RETENTION_DATABASE_URL (role app_retention) and the file
      storage (below).
  person:erase --slug <slug> --person <id or email> --confirm <the same id or email>
      Erasure of one person of one organisation (DPDP / DSAR): sign-in rows and personal rows deleted, the person and
      the login anonymised ("Erased person"), history and audit kept. The last active administrator is refused.
      Recorded in the operator audit. Uses RETENTION_DATABASE_URL and the file storage (below).
  alerts:expiry --slug <slug> [--today YYYY-MM-DD]
      Run the daily licence expiry and asset warranty alerts of one organisation now (M5-LIC-03; the scheduler does it
      once a day). Each alert is raised once per lead time and date, so running it again raises nothing new. The
      notifications follow through the worker (outbox relay). --today moves the clock (testing). Uses DATABASE_URL.
  plans:contract-check
      Run the daily contract job of operator-managed plans now (M6-BILL-05, ED-77; the scheduler does it once a day):
      reminders to every operator before a contract ends (PLAN_REMINDER_DAYS, 30 and 7) and the record of a lapsed
      one. Each reminder is sent once per end date, so running it again sends nothing new. Mails go through SMTP_URL.
      Uses OPERATOR_DATABASE_URL (the operator role).
  billing:provider-import-env [--label <text>]
      Development and tests only (refused when NODE_ENV=production; ED-85): copies RAZORPAY_KEY_ID,
      RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET (or their _FILE forms) from the environment into a payment
      provider of the operator console (disabled; the secrets encrypted with the api's master key). Enable it in the
      console after its connection test. In production the operator adds providers in the console only. Uses
      MIGRATOR_DATABASE_URL (the owner) and MASTER_KEY / MASTER_KEY_FILE.
  tenant:export --slug <slug> --out <file.zip>
      The full data export of ONE organisation (the archive of Settings > Data export, M4-SHA-02) written to a local
      file. For giving back one organisation's data from a database restored to a side server
      (docs/engineering/runbooks/backup-and-restore.md); writes nothing to the database. Reads in one tenant
      transaction of DATABASE_URL (runtime role, RLS: that organisation's rows only); files from the storage (below).
  demo:review-tenant [--slug app-review] [--email <email>] [--reset] [--new-password] [--sheet <file.pdf>]
      The App Review demo organisation for Apple's and Google's reviewers (M6-MOBL-01, ED-95). Creates it (Pro, fake
      data only, marked app_review) with ONE reviewer login (Asset manager, never expires, no two-step verification;
      it cannot manage users, the plan or billing, turn on two-step verification or create another organisation), or
      makes sure it is complete. --reset puts the demo data back (the scheduler can do it nightly:
      APP_REVIEW_NIGHTLY_RESET with APP_REVIEW_TENANT_SLUG). The password is generated on creation or with
      --new-password and printed ONCE (it ends the reviewer's sign-ins); paste it into the store's review notes.
      --sheet writes the printable reviewer sheet (sign-in steps without the password, label QR codes). A slug that
      belongs to another organisation is refused. Uses DATABASE_URL, IDENTITY_DATABASE_URL, RETENTION_DATABASE_URL
      (the reset's wipe), MASTER_KEY / MASTER_KEY_FILE and the file storage (below). --email defaults to
      app-review@<slug>.example.
  demo:sales-tenant [--slug sales-demo] [--email <email>] [--reset] [--new-password]
      The sales demo organisation the founder shows to prospective customers (ED-110). Creates it ("Axemtra Sales
      Demo", Pro, fake data only, marked sales_demo) with ONE Owner login (Administrator), or makes sure it is
      complete. --email is needed the first time: an address you read, the demo sends mail only to it; another
      --email later changes the Owner's address. --reset puts the demo data and the default settings back now (the
      Owner keeps the login, sessions and two-step sign-in). The password is generated on creation or with
      --new-password and printed ONCE (it ends the Owner's sign-ins, two-step sign-in stays). An organisation that is
      not the sales demo organisation, or is the App Review one, is refused. --slug defaults to SALES_DEMO_TENANT_SLUG,
      else sales-demo. Uses DATABASE_URL, IDENTITY_DATABASE_URL, RETENTION_DATABASE_URL (the reset's wipe),
      MASTER_KEY / MASTER_KEY_FILE and the file storage (below).
  retention:run
      Drop the months of audit_log, asset_history and webhook_delivery past AUDIT_LOG_RETENTION_MONTHS (36) /
      ASSET_HISTORY_RETENTION_MONTHS (84) / WEBHOOK_DELIVERY_RETENTION_MONTHS (3) now, then remove each organisation's audit entries older than its own
      audit retention (Settings > Audit log; M5-AUD-02), then the records past their period (ED-93): ended sessions
      (RETENTION_SESSION_DAYS 90), security events (RETENTION_SECURITY_EVENT_MONTHS 12), the operator audit
      (RETENTION_OPERATOR_AUDIT_MONTHS 24; purge, erasure and billing records kept), notifications
      (RETENTION_NOTIFICATION_MONTHS 12), Contact support messages (RETENTION_SUPPORT_REQUEST_MONTHS 24) and sign-ups
      (RETENTION_SIGNUP_DAYS 30), then the billing records past 8 whole financial years (payments, refunds, invoices
      and credit notes with their PDFs, the subscriptions of deleted organisations) (the scheduler does all of it
      daily). Uses RETENTION_DATABASE_URL and the file storage (below).

The file storage (ED-102) is the bucket switched on in the operator console (Settings > Storage), read with
OPERATOR_DATABASE_URL and the api's MASTER_KEY_FILE / MASTER_KEY, else the S3_* / FILES_LOCAL_DIR of the environment.
Without OPERATOR_DATABASE_URL, DATABASE_URL says whether one is switched on. A command that cannot find out is refused.
Run these commands in the scheduler container: it has all of them.
`;

/** What operator:create / operator:reset need: argon2id with the api's parameters, the api's master key. */
function operatorDeps(): OperatorAccountDeps {
  const config = loadConfig({
    ...process.env,
    APP_ROLE: 'api',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://unused@localhost/unused',
    IDENTITY_DATABASE_URL:
      process.env.IDENTITY_DATABASE_URL ?? 'postgres://unused@localhost/unused',
  });
  let ephemeral = false;
  const secretBox = createStandaloneSecretBox(config, () => (ephemeral = true));
  if (ephemeral) {
    console.error(
      'no MASTER_KEY / MASTER_KEY_FILE: the TOTP secret would be unreadable by the api. Set the same master key the api uses.',
    );
    process.exit(2);
  }
  return { passwords: new PasswordService(config), secretBox, totpIssuer: config.TOTP_ISSUER };
}

function printCredentials(c: IssuedOperatorCredentials): void {
  console.log(`operator:  ${c.email} (${c.id})`);
  console.log(`password:  ${c.password}`);
  console.log(`TOTP key:  ${c.totpSecret}`);
  console.log(`TOTP URI:  ${c.otpauthUri}`);
  console.log(
    'Shown ONCE: add the key (or the URI as a QR code) to an authenticator app and keep the password in a password manager.',
  );
}

/** The sign-in pool of a CLI command (role app_identity, M4-DB-01, ED-61). */
function identityDb(): IdentityDb {
  return new IdentityDb(
    new TenancyService({
      connectionString: need('IDENTITY_DATABASE_URL'),
      poolMax: 2,
      applicationName: 'assettracker-cli-identity',
    }),
  );
}

/** Who runs a retention command, as the operator audit records it. */
function cliActor(): RetentionActor {
  let user = 'unknown';
  try {
    user = userInfo().username;
  } catch {
    // no user name in some containers
  }
  return { subject: `cli:${user}` };
}

/** Settings of the retention commands: storage (purge, erase) and the retention periods, from the environment. */
function retentionConfig() {
  return loadConfig({
    ...process.env,
    APP_ROLE: 'worker',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://unused@localhost/unused',
  });
}

/** The retention role's pool (M4-DB-02, ED-62). */
function retentionDb(): TenancyService {
  return new TenancyService({
    connectionString: need('RETENTION_DATABASE_URL'),
    poolMax: 2,
    applicationName: 'assettracker-cli-retention',
  });
}

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is required for this command`);
    process.exit(2);
  }
  return v;
}

/**
 * The file storage in force (ED-102): the bucket switched on in the operator console, else the `S3_*` of the
 * environment. It is read BEFORE the command does anything: files of the wrong bucket would be left behind or missing.
 */
async function storageInForce(
  config: ReturnType<typeof loadConfig>,
): Promise<{ storage: ServiceStorageAdapter; close: () => Promise<void> }> {
  const runtime = new TenancyService({
    connectionString: config.DATABASE_URL!,
    poolMax: 1,
    applicationName: 'assettracker-cli-settings',
  });
  const settings = new ServiceSettings(
    config,
    createStandaloneSecretBox(config),
    runtime,
    settingsReader(config),
  );
  const close = async () => {
    await settings.onModuleDestroy();
    await runtime.onModuleDestroy();
  };
  try {
    await settings.storageAccount();
  } catch (err) {
    await close();
    throw err;
  }
  const storage = createServiceStorage(settings, config);
  return {
    storage,
    close: async () => {
      storage.close();
      await close();
    },
  };
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);

  switch (command) {
    case 'tenant:create': {
      const { values } = parseArgs({
        args: rest,
        options: {
          name: { type: 'string' },
          'admin-email': { type: 'string' },
          'admin-name': { type: 'string' },
          slug: { type: 'string' },
          currency: { type: 'string' },
          country: { type: 'string' },
        },
      });
      if (!values.name || !values['admin-email']) {
        console.error('tenant:create needs --name and --admin-email\n\n' + USAGE);
        return 2;
      }
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      const identity = identityDb();
      try {
        const result = await bootstrapTenant(
          { tenancy, identity },
          {
            name: values.name,
            adminEmail: values['admin-email'],
            adminName: values['admin-name'],
            slug: values.slug,
            baseCurrency: values.currency,
            country: values.country,
          },
        );
        const { invitationToken, ...summary } = result;
        console.log(JSON.stringify(summary, null, 2));
        if (invitationToken) {
          // Dev convenience until the invitation mail (M1-AUTH) exists. Shown once; only its hash is stored.
          console.log(`invitation token (shown once): ${invitationToken}`);
        } else {
          console.log('tenant already existed: no new invitation was issued');
        }
        return 0;
      } finally {
        await tenancy.onModuleDestroy();
        await identity.close();
      }
    }

    case 'tenant:mfa-policy': {
      const { values } = parseArgs({
        args: rest,
        options: { slug: { type: 'string' }, mode: { type: 'string' } },
      });
      if (!values.slug || !['off', 'admins', 'all'].includes(values.mode ?? '')) {
        console.error('tenant:mfa-policy needs --slug and --mode off|admins|all\n\n' + USAGE);
        return 2;
      }
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      try {
        const entry = await tenancy.withPreTenantTx((trx) =>
          trx.tenant_directory.findUnique({ where: { slug: values.slug! } }),
        );
        if (!entry) {
          console.error(`no tenant with slug ${values.slug}`);
          return 1;
        }
        await tenancy.withTenantTx({ tenantId: entry.tenant_id }, async (trx) => {
          const tenant = await trx.tenant.findUniqueOrThrow({ where: { id: entry.tenant_id } });
          await trx.tenant.update({
            where: { id: entry.tenant_id },
            data: { settings: { ...(tenant.settings as object), mfa_required: values.mode! } },
          });
        });
        console.log(`${values.slug}: mfa_required = ${values.mode}`);
        return 0;
      } finally {
        await tenancy.onModuleDestroy();
      }
    }

    case 'tenant:api-limit': {
      const { values } = parseArgs({
        args: rest,
        options: {
          slug: { type: 'string' },
          'per-minute': { type: 'string' },
          note: { type: 'string' },
        },
      });
      const setting = parseApiLimitSetting(values['per-minute']);
      if (!values.slug || !setting) {
        console.error(
          'tenant:api-limit needs --slug and --per-minute <1-1000000>|unlimited|default\n\n' +
            USAGE,
        );
        return 2;
      }
      const result = await withOwnerClient(
        need('MIGRATOR_DATABASE_URL'),
        (client) =>
          setTenantApiLimit(client, {
            slug: values.slug!,
            setting,
            ...(values.note ? { note: values.note } : {}),
            subject: cliActor().subject,
          }),
        'assettracker-cli',
      );
      if (!result) {
        console.error(`no tenant with slug ${values.slug}`);
        return 1;
      }
      console.log(
        `${values.slug}: API rate limit = ${
          result.perMinute === 'default'
            ? 'the default (RATE_LIMIT_PER_MINUTE)'
            : result.perMinute === null
              ? 'unlimited'
              : `${result.perMinute} requests per minute`
        }`,
      );
      return 0;
    }

    case 'seed': {
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      const identity = identityDb();
      try {
        const { tenants } = await seedDemoData(
          { tenancy, identity },
          {
            logger: { info: (m) => console.log(m) },
            secretBox: createStandaloneSecretBox(
              loadConfig({
                ...process.env,
                APP_ROLE: 'api',
                IDENTITY_DATABASE_URL: need('IDENTITY_DATABASE_URL'),
              }),
              (m) => console.warn(m),
            ),
          },
        );
        console.log(JSON.stringify(tenants, null, 2));
        return 0;
      } finally {
        await tenancy.onModuleDestroy();
        await identity.close();
      }
    }

    case 'operator:create':
    case 'operator:reset':
    case 'operator:disable': {
      const { values } = parseArgs({
        args: rest,
        options: { email: { type: 'string' }, name: { type: 'string' } },
      });
      if (!values.email || (command === 'operator:create' && !values.name)) {
        console.error(`${command} needs --email${command === 'operator:create' ? ' and --name' : ''}

${USAGE}`);
        return 2;
      }
      const url = need('MIGRATOR_DATABASE_URL');
      if (command === 'operator:disable') {
        const done = await withOwnerClient(
          url,
          (c) => disableOperatorAccount(c, { email: values.email! }),
          'assettracker-cli',
        );
        console.log(
          done
            ? `${values.email}: disabled, sessions ended`
            : `no operator with the email ${values.email}`,
        );
        return done ? 0 : 1;
      }
      const deps = operatorDeps();
      const issued = await withOwnerClient(
        url,
        (c) =>
          command === 'operator:create'
            ? createOperatorAccount(c, deps, { email: values.email!, displayName: values.name! })
            : resetOperatorAccount(c, deps, { email: values.email! }),
        'assettracker-cli',
      );
      printCredentials(issued);
      return 0;
    }

    case 'operator:list': {
      const rows = await withOwnerClient(
        need('MIGRATOR_DATABASE_URL'),
        listOperatorAccounts,
        'assettracker-cli',
      );
      if (rows.length === 0) console.log('no operator accounts (create one with operator:create)');
      for (const r of rows) {
        console.log(
          `${r.email}	${r.display_name}	${r.status}	created ${r.created_at.toISOString()}	last sign-in ${r.last_login_at?.toISOString() ?? 'never'}`,
        );
      }
      return 0;
    }

    case 'schema:lint': {
      const violations = await withOwnerClient(need('MIGRATOR_DATABASE_URL'), async (client) => [
        ...(await schemaLint(client)),
        ...(await auditRoles(client)),
      ]);
      if (violations.length > 0) {
        console.error(`schema lint FAILED (${violations.length} violation(s)):`);
        for (const v of violations) console.error(`  - ${v}`);
        return 1;
      }
      console.log('schema lint OK (0 violations); role audit OK');
      return 0;
    }

    case 'db:ensure-partitions': {
      const { values } = parseArgs({ args: rest, options: { months: { type: 'string' } } });
      const months = Number(values.months ?? 12);
      if (!Number.isInteger(months) || months < 1 || months > 120) {
        console.error('--months must be an integer between 1 and 120');
        return 2;
      }
      const created = await withOwnerClient(need('MIGRATOR_DATABASE_URL'), (c) =>
        ensurePartitions(c, new Date(), months),
      );
      console.log(`partitions created: ${created}`);
      return 0;
    }

    case 'tenant:purge':
    case 'person:erase': {
      const { values } = parseArgs({
        args: rest,
        options: {
          slug: { type: 'string' },
          person: { type: 'string' },
          confirm: { type: 'string' },
        },
      });
      if (!values.slug || !values.confirm || (command === 'person:erase' && !values.person)) {
        console.error(
          `${command} needs --slug${command === 'person:erase' ? ', --person' : ''} and --confirm\n\n${USAGE}`,
        );
        return 2;
      }
      const config = retentionConfig();
      const retention = retentionDb();
      const { storage, close } = await storageInForce(config);
      try {
        if (command === 'tenant:purge') {
          const result = await purgeTenant(
            { retention, storage },
            { slug: values.slug, confirm: values.confirm, actor: cliActor() },
          );
          console.log(JSON.stringify(result, null, 2));
          console.log(`${values.slug}: purged (${result.objects} stored file(s) removed)`);
        } else {
          const result = await erasePerson(
            { retention, storage },
            {
              slug: values.slug,
              who: values.person!,
              confirm: values.confirm,
              actor: cliActor(),
            },
          );
          console.log(JSON.stringify(result, null, 2));
          console.log(`person ${result.personId} of ${values.slug}: erased`);
        }
        return 0;
      } catch (err) {
        if (err instanceof RetentionRefusedError) {
          console.error(`refused: ${err.message}`);
          return 1;
        }
        throw err;
      } finally {
        await close();
        await retention.onModuleDestroy();
      }
    }

    case 'demo:review-tenant': {
      const { values } = parseArgs({
        args: rest,
        options: {
          slug: { type: 'string' },
          email: { type: 'string' },
          reset: { type: 'boolean' },
          'new-password': { type: 'boolean' },
          sheet: { type: 'string' },
        },
      });
      const slug = values.slug ?? process.env.APP_REVIEW_TENANT_SLUG ?? DEFAULT_REVIEW_SLUG;
      const email = values.email ?? `app-review@${slug}.example`;
      const config = loadConfig({
        ...process.env,
        APP_ROLE: 'api',
        DATABASE_URL: need('DATABASE_URL'),
        IDENTITY_DATABASE_URL: need('IDENTITY_DATABASE_URL'),
      });
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      const retention = retentionDb();
      const identity = identityDb();
      const passwords = new PasswordService(config);
      const files = await storageInForce(config);
      try {
        const result = await ensureReviewTenant(
          {
            tenancy,
            retention,
            identity,
            storage: files.storage,
            secretBox: createStandaloneSecretBox(config, (m) => console.warn(m)),
            hashPassword: (p) => passwords.hash(p),
          },
          { slug, email, reset: values.reset, newPassword: values['new-password'] },
        );
        const { password, ...summary } = result;
        console.log(JSON.stringify(summary, null, 2));
        console.log(`${slug}: ${result.created ? 'created' : values.reset ? 'reset' : 'checked'}`);
        console.log(`reviewer:  ${result.reviewerEmail}`);
        if (password) {
          console.log(`password:  ${password}`);
          console.log(
            'Shown ONCE: paste it into the App Review notes (App Store Connect, Google Play Console). Only its hash is stored.',
          );
        }
        if (values.sheet) {
          const labels = await reviewSheetLabels(tenancy, result.tenantId, slug);
          const pdf = await renderReviewSheet({
            webBaseUrl: config.WEB_BASE_URL,
            reviewerEmail: result.reviewerEmail,
            slug,
            labels,
          });
          await writeFile(values.sheet, pdf);
          console.log(`sheet:     ${values.sheet} (${labels.length} label(s))`);
        }
        return 0;
      } catch (err) {
        if (err instanceof ReviewTenantRefusedError) {
          console.error(`refused: ${err.message}`);
          return 1;
        }
        throw err;
      } finally {
        await files.close();
        await tenancy.onModuleDestroy();
        await retention.onModuleDestroy();
        await identity.close();
      }
    }

    case 'demo:sales-tenant': {
      const { values } = parseArgs({
        args: rest,
        options: {
          slug: { type: 'string' },
          email: { type: 'string' },
          reset: { type: 'boolean' },
          'new-password': { type: 'boolean' },
        },
      });
      const slug = values.slug ?? process.env.SALES_DEMO_TENANT_SLUG ?? DEFAULT_SALES_SLUG;
      const config = loadConfig({
        ...process.env,
        APP_ROLE: 'api',
        DATABASE_URL: need('DATABASE_URL'),
        IDENTITY_DATABASE_URL: need('IDENTITY_DATABASE_URL'),
      });
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      const retention = retentionDb();
      const identity = identityDb();
      const passwords = new PasswordService(config);
      const files = await storageInForce(config);
      try {
        const result = await ensureSalesTenant(
          {
            tenancy,
            retention,
            identity,
            storage: files.storage,
            secretBox: createStandaloneSecretBox(config, (m) => console.warn(m)),
            hashPassword: (p) => passwords.hash(p),
          },
          { slug, email: values.email, reset: values.reset, newPassword: values['new-password'] },
        );
        const { password, ...summary } = result;
        console.log(JSON.stringify(summary, null, 2));
        console.log(`${slug}: ${result.created ? 'created' : values.reset ? 'reset' : 'checked'}`);
        console.log(`owner:     ${result.ownerEmail}`);
        if (password) {
          console.log(`password:  ${password}`);
          console.log(
            'Shown ONCE. Turn on two-step sign-in for this login now (Account > Security).',
          );
        }
        return 0;
      } catch (err) {
        if (err instanceof SalesDemoRefusedError) {
          console.error(`refused: ${err.message}`);
          return 1;
        }
        throw err;
      } finally {
        await files.close();
        await tenancy.onModuleDestroy();
        await retention.onModuleDestroy();
        await identity.close();
      }
    }

    case 'tenant:export': {
      const { values } = parseArgs({
        args: rest,
        options: { slug: { type: 'string' }, out: { type: 'string' } },
      });
      if (!values.slug || !values.out) {
        console.error(`tenant:export needs --slug and --out\n\n${USAGE}`);
        return 2;
      }
      const config = retentionConfig();
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli-export',
      });
      const files = await storageInForce(config);
      try {
        const result = await exportTenantArchive(
          { tenancy, storage: files.storage },
          {
            slug: values.slug,
            out: values.out,
            appVersion: getVersionInfo(config).version,
            requestedBy: cliActor().subject,
          },
        );
        console.log(JSON.stringify(result, null, 2));
        console.log(`${values.slug}: ${result.sizeBytes} bytes written to ${result.path}`);
        return 0;
      } catch (err) {
        if (err instanceof TenantArchiveRefusedError) {
          console.error(`refused: ${err.message}`);
          return 1;
        }
        throw err;
      } finally {
        await files.close();
        await tenancy.onModuleDestroy();
      }
    }

    case 'alerts:expiry': {
      const { values } = parseArgs({
        args: rest,
        options: { slug: { type: 'string' }, today: { type: 'string' } },
      });
      if (!values.slug || (values.today && !/^\d{4}-\d{2}-\d{2}$/.test(values.today))) {
        console.error(
          'alerts:expiry needs --slug (and --today as YYYY-MM-DD when given)\n\n' + USAGE,
        );
        return 2;
      }
      const tenancy = new TenancyService({
        connectionString: need('DATABASE_URL'),
        poolMax: 2,
        applicationName: 'assettracker-cli',
      });
      try {
        const entry = await tenancy.withPreTenantTx((trx) =>
          trx.tenant_directory.findUnique({ where: { slug: values.slug! } }),
        );
        if (!entry) {
          console.error(`no tenant with slug ${values.slug}`);
          return 1;
        }
        const result = await tenancy.withTenantTx({ tenantId: entry.tenant_id }, async (trx) => {
          // ED-84: the organisation's day unless --today moves the clock
          const today = values.today ?? (await tenantToday(trx));
          const tenant = await trx.tenant.findFirstOrThrow({ select: { settings: true } });
          const settings = parseExpiryAlertSettings(
            (tenant.settings as Record<string, unknown> | null)?.expiry_alerts,
          );
          return runExpiryAlerts(trx, new PgOutboxPublisher(), settings, today);
        });
        console.log(
          `${values.slug} ${result.today}: ${result.licenses} licence alert(s), ${result.warranties} warranty alert(s) raised`,
        );
        return 0;
      } finally {
        await tenancy.onModuleDestroy();
      }
    }

    case 'plans:contract-check': {
      const config = loadConfig({ ...process.env, APP_ROLE: 'scheduler' });
      const db = new TenancyService({
        connectionString: need('OPERATOR_DATABASE_URL'),
        poolMax: 1,
        applicationName: 'assettracker-cli',
      });
      // ED-101: the mail account of the operator console when one is switched on, as the scheduler's own run uses
      const settings = new ServiceSettings(config, createStandaloneSecretBox(config), db, db);
      await settings.refresh();
      const transport = new ServiceMailTransport(
        settings,
        config.SMTP_URL ? new SmtpMailTransport(config.SMTP_URL) : new UnconfiguredMailTransport(),
        new OutboundPolicy(config.OUTBOUND_PRIVATE_ALLOWLIST),
      );
      const mailOn = transport.verify !== undefined;
      try {
        const result = await runContractCheck({
          db,
          mail: async (to, mail) => {
            if (!mailOn) return false;
            const rendered = renderTemplate('notification.message', undefined, { ...mail });
            await transport.deliver({
              from: config.MAIL_FROM,
              to,
              subject: rendered.subject,
              text: rendered.text,
              html: rendered.html,
            });
            return true;
          },
          reminderDays: planReminderDays(config),
          defaultGraceDays: config.PLAN_GRACE_DAYS,
          consoleUrl: `${config.WEB_BASE_URL.replace(/\/+$/, '')}/operator`,
        });
        console.log(`contract check: ${result.reminded} reminded, ${result.lapsed} lapsed`);
        if (!mailOn) {
          console.log(
            '(no SMTP_URL and no mail account in the operator console: no mail was sent)',
          );
        }
        return 0;
      } finally {
        transport.close();
        await db.onModuleDestroy();
      }
    }
    case 'billing:provider-import-env': {
      const { values } = parseArgs({ args: rest, options: { label: { type: 'string' } } });
      if (process.env.NODE_ENV === 'production') {
        console.error(
          'billing:provider-import-env is for development and tests: add providers in the operator console',
        );
        return 2;
      }
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = readSecret('RAZORPAY_KEY_SECRET');
      const webhookSecret = readSecret('RAZORPAY_WEBHOOK_SECRET');
      if (
        !keyId ||
        !/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(keyId) ||
        !keySecret ||
        !webhookSecret
      ) {
        console.error(
          'RAZORPAY_KEY_ID (rzp_test_...), RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET (or their _FILE forms) are required',
        );
        return 2;
      }
      const { secretBox } = operatorDeps();
      const id = uuidv7();
      const sealed = await sealSecrets(secretBox, id, {
        key_secret: keySecret,
        webhook_secret: webhookSecret,
      });
      await withOwnerClient(
        need('MIGRATOR_DATABASE_URL'),
        (c) =>
          c.query(
            `insert into identity.payment_provider
               (id, kind, label, mode, status, key_id, secret_ciphertext, secret_hints, created_by, updated_by)
             values ($1, 'razorpay', $2, $3, 'disabled', $4, $5, $6, 'cli', 'cli')`,
            [
              id,
              (values.label ?? 'Razorpay (from the environment)').slice(0, 80),
              keyId.startsWith('rzp_live_') ? 'live' : 'test',
              keyId,
              Buffer.from(sealed),
              JSON.stringify({
                key_secret: lastFour(keySecret),
                webhook_secret: lastFour(webhookSecret),
              }),
            ],
          ),
        'assettracker-cli',
      );
      // never the secrets: the id and the public key id only
      console.log(
        `payment provider ${id} added (Razorpay ${keyId}, disabled): test and enable it in the operator console`,
      );
      return 0;
    }
    case 'retention:run': {
      const config = retentionConfig();
      const result = await withOwnerClient(
        need('RETENTION_DATABASE_URL'),
        (c) =>
          dropExpiredPartitions(
            c,
            {
              auditLogMonths: config.AUDIT_LOG_RETENTION_MONTHS,
              assetHistoryMonths: config.ASSET_HISTORY_RETENTION_MONTHS,
              webhookDeliveryMonths: config.WEBHOOK_DELIVERY_RETENTION_MONTHS,
            },
            cliActor(),
          ),
        'assettracker-cli-retention',
      );
      console.log(
        result.dropped.length
          ? `dropped: ${result.dropped.join(', ')}`
          : 'nothing to drop (every month is within its retention period)',
      );
      console.log(
        `audit_log keeps from ${result.keepsFrom.audit_log}, asset_history from ${result.keepsFrom.asset_history}`,
      );
      const purged = await withOwnerClient(
        need('RETENTION_DATABASE_URL'),
        (c) =>
          purgeExpiredAuditEntries(c, config.AUDIT_LOG_RETENTION_MONTHS, cliActor(), new Date(), {
            planGraceDays: config.PLAN_GRACE_DAYS,
          }),
        'assettracker-cli-retention',
      );
      for (const p of purged) {
        console.log(
          `organisation ${p.tenantId}: ${p.deleted} audit entries before ${p.keepsFrom} removed (keeps ${p.months} months)`,
        );
      }
      if (purged.length === 0)
        console.log('no organisation has audit entries past its own retention');
      // 0.8.5 (ED-93): the records that had no end (sessions, security log, operator audit, notifications, Contact
      // support messages, sign-ups)
      const records = await withOwnerClient(
        need('RETENTION_DATABASE_URL'),
        (c) => purgeExpiredRecords(c, recordRetentionOf(config), cliActor()),
        'assettracker-cli-retention',
      );
      const tables = Object.entries(records.deleted);
      console.log(
        tables.length
          ? `records deleted: ${tables.map(([t, n]) => `${t} ${n}`).join(', ')}`
          : 'no record is past its retention period',
      );
      if (records.signupsExpired > 0) {
        console.log(`expired sign-ups cleared of their secrets: ${records.signupsExpired}`);
      }
      // AUDIT B.163 (ED-112): the billing records past their 8 financial years
      const { storage, close } = await storageInForce(config);
      try {
        const billing = await withOwnerClient(
          need('RETENTION_DATABASE_URL'),
          (c) =>
            purgeExpiredBillingRecords(c, storage, cliActor(), new Date(), {
              batchSize: config.RETENTION_BATCH_SIZE,
            }),
          'assettracker-cli-retention',
        );
        const billed = Object.entries(billing.deleted);
        console.log(
          billed.length
            ? `billing records before ${billing.before} deleted: ${billed.map(([t, n]) => `${t} ${n}`).join(', ')} (${billing.objects} PDF(s))`
            : `no billing record is older than ${billing.before}`,
        );
      } finally {
        await close();
      }
      return 0;
    }

    default:
      console.error(USAGE);
      return command ? 2 : 0;
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof SettingsUnreadableError) {
      console.error(
        'refused, nothing was done: this command cannot tell which file storage is in use. Run it with the OPERATOR_DATABASE_URL and the MASTER_KEY_FILE (or MASTER_KEY) of the api, for example in the scheduler container.',
      );
      process.exit(1);
    }
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exit(1);
  },
);
