import {
  CIN_PATTERN,
  GST_RATE_BP,
  INR_AUTO_DEBIT_LIMIT_MINOR,
  SUPPORT_EMAIL,
  WEBHOOK_DELIVERY_RETENTION_MONTHS,
} from '@assettracker/schemas';
import { z } from 'zod';
import { parseTrustProxy } from './trust-proxy.js';
import { versionAtLeast } from './app-version.js';

export const APP_ROLES = ['api', 'worker', 'scheduler', 'migrate'] as const;
export type AppRole = (typeof APP_ROLES)[number];

/**
 * The shortest time a cancelled organisation's data is kept before the purge: the Privacy policy and Terms of service
 * say 30 days. Neither the setting nor an operator's choice goes below it.
 */
export const MIN_CANCEL_RETENTION_DAYS = 30;

const postgresUrl = z
  .string()
  .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres:// or postgresql:// URL');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ROLE: z.enum(APP_ROLES).default('api'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    /** Runtime role (`app_user`), through PgBouncer in transaction mode. */
    DATABASE_URL: postgresUrl.optional(),
    /**
     * The sign-in role (`app_identity`, M4-DB-01, ED-61): the `identity` tables of authentication (passwords,
     * sessions, phone tokens, MFA, throttling, reset and invitation tokens) and nothing in schema `app`; its own
     * pool, through PgBouncer like DATABASE_URL. Required by the `api` role; worker and scheduler never get it.
     */
    IDENTITY_DATABASE_URL: postgresUrl.optional(),
    /**
     * The retention role (`app_retention`, M4-DB-02, ED-62): drops the monthly partitions past retention (the
     * scheduler's daily partition job) and runs the offboarding purge and person erasure (CLI). Through PgBouncer.
     * Scheduler and CLI only; unset = the scheduler skips the drop (and logs it).
     */
    RETENTION_DATABASE_URL: postgresUrl.optional(),
    /** Whole months `app.audit_log` keeps (older monthly partitions are dropped). Plan tiers come with billing (M6). */
    AUDIT_LOG_RETENTION_MONTHS: z.coerce.number().int().min(12).max(1200).default(36),
    /** Whole months `app.asset_history` keeps: the assets' own history, so longer than the audit log by default. */
    ASSET_HISTORY_RETENTION_MONTHS: z.coerce.number().int().min(12).max(1200).default(84),
    /** M5-HOOK-03 (ED-74): whole months `app.webhook_delivery` (the delivery log) keeps. */
    WEBHOOK_DELIVERY_RETENTION_MONTHS: z.coerce
      .number()
      .int()
      .min(1)
      .max(120)
      .default(WEBHOOK_DELIVERY_RETENTION_MONTHS),
    /**
     * 0.8.5 (ED-93, lawyer brief F-1, F-2): how long records that had no end are kept, deleted daily by the retention
     * role (the partition job and `cli retention:run`). PROPOSALS to confirm with the lawyer
     * (docs/legal/data-inventory.md). Sign-in sessions (browser, phone, our operators') this many days after they
     * ended (signed out, revoked or expired; with their IP address and user agent)...
     */
    RETENTION_SESSION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
    /** ...the security log (`identity.security_event`: failed sign-ins, lockouts, two-step events), whole months... */
    RETENTION_SECURITY_EVENT_MONTHS: z.coerce.number().int().min(1).max(240).default(12),
    /** ...our operator audit (the records of a purge and of an erasure are kept)... */
    RETENTION_OPERATOR_AUDIT_MONTHS: z.coerce.number().int().min(1).max(240).default(24),
    /** ...in-app notifications, read or not (and their delivery records)... */
    RETENTION_NOTIFICATION_MONTHS: z.coerce.number().int().min(1).max(240).default(12),
    /** ...Contact support messages, counted from their last change (and the operator console's copy)... */
    RETENTION_SUPPORT_REQUEST_MONTHS: z.coerce.number().int().min(1).max(240).default(24),
    /** ...and sign-ups, this many days after they ended (expired, or finished) or were left unfinished. */
    RETENTION_SIGNUP_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** Rows one retention transaction deletes at most (each batch commits with its own operator audit row). */
    RETENTION_BATCH_SIZE: z.coerce.number().int().min(10).max(50_000).default(5_000),
    /**
     * 0.8.5 (lawyer brief F-6): the version of the Terms of Service and the Privacy policy a sign-up accepts (and,
     * since 0.8.6, an accepted invitation), stored with the acceptance. Change it when the published texts change (a
     * date is fine).
     */
    LEGAL_TERMS_VERSION: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,40}$/)
      .default('2026-12-29'),
    /** Owner role (`app_owner`), DIRECT to Postgres. Used only by the `migrate` role. */
    MIGRATOR_DATABASE_URL: postgresUrl.optional(),
    /**
     * Connections of each pool of a process (the tenant pool and the sign-in pool), through PgBouncer. 20 since the load
     * test of M6-MON-04 (docs/engineering/capacity.md, AUDIT B.118): at 10 the api queued requests for a connection
     * while PostgreSQL still had idle CPU (p95 4.1 s at 80 requests a second on 4 vCPU; 0.3 s at 20). PgBouncer's
     * `default_pool_size` must be at least as large, or the queue only moves there.
     */
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    /** `migrate` role only: also create the demo tenants (dev; refused when NODE_ENV=production). */
    SEED_DEMO_DATA: z.stringbool().default(false),

    /** Prefix of the `type` URI in problem+json documents (`<base>/<code>`). */
    PROBLEM_TYPE_BASE: z.url().default('https://api.assettracker.test/problems'),
    /** How long a duplicate Idempotency-Key request waits for the first before answering 409. */
    IDEMPOTENCY_LOCK_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(3_000),

    // --- files, scanning (M2-FILE, src/storage, src/files) ------------------------------------
    /**
     * Object storage behind the StorageAdapter: `s3` (any S3-compatible store: MinIO in dev and
     * self-hosted, AWS S3 in Cloud) or `local` (a directory, served by the API itself; the
     * self-hosted fallback). Default: `s3` when S3_ENDPOINT is set, else `local`.
     */
    STORAGE_DRIVER: z.enum(['s3', 'local']).optional(),
    S3_ENDPOINT: z.url().optional(),
    /** Host that BROWSERS use to reach the store (presigned URLs are built for it); defaults to S3_ENDPOINT. */
    S3_PUBLIC_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name')
      .default('assettracker-files'),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /** Docker-secret form of the secret key (wins over S3_SECRET_ACCESS_KEY). */
    S3_SECRET_ACCESS_KEY_FILE: z.string().min(1).optional(),
    /** Path-style addressing (required by MinIO and most self-hosted stores). */
    S3_FORCE_PATH_STYLE: z.stringbool().default(true),
    /** Create the bucket at startup when it does not exist (dev / bundled MinIO). */
    S3_CREATE_BUCKET: z.stringbool().default(false),
    /**
     * Tests only (ED-102): S3 servers that stand in for Cloudflare R2 and Amazon S3 when the operator console's Storage
     * settings name one of them (path style). Unset in every real use: the address is built from the settings.
     */
    STORAGE_R2_ENDPOINT_BASE: z.url().optional(),
    STORAGE_S3_ENDPOINT_BASE: z.url().optional(),
    /** `local` driver: directory that holds the objects (a volume shared by api and worker). */
    FILES_LOCAL_DIR: z.string().min(1).default('./data/files'),
    /**
     * `local` driver: the public base URL of the API as browsers see it; presigned URLs are
     * `<base>/v1/files/<token>`. Point it at a dedicated cookie-less host to serve files from a
     * different origin than the app.
     */
    FILES_BASE_URL: z.url().optional(),
    /** Lifetime of a presigned upload URL. */
    FILES_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
    /** Lifetime of a presigned download URL. */
    FILES_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(120),
    /**
     * ED-48: a picture uploaded through a Photo field (`purpose: picture`) that never became the
     * record's picture is deleted by the attachment sweep once it is this old (24 h). Tests shorten it.
     */
    FILES_PENDING_PICTURE_MAX_AGE_SECONDS: z.coerce
      .number()
      .int()
      .min(1)
      .max(30 * 86_400)
      .default(86_400),
    /** Hard ceiling of one upload in bytes, whatever the tenant tier says. */
    FILES_MAX_BYTES_CEILING: z.coerce
      .number()
      .int()
      .min(1024)
      .max(2_147_483_647)
      .default(100 * 1024 * 1024),
    /**
     * Imports (M2-IMP-01): most data rows of one file, rows per worker step, running imports per tenant. Since ED-81
     * the plan sets an organisation's own numbers (Free 5,000 rows and 1 import at a time, Starter 25,000 and 2, Pro
     * 100,000 and 3, Enterprise 100,000 and 4); these two are the server's ceilings over every plan.
     */
    IMPORT_MAX_ROWS: z.coerce.number().int().min(10).max(1_000_000).default(100_000),
    IMPORT_BATCH_ROWS: z.coerce.number().int().min(1).max(5_000).default(1_000),
    IMPORT_MAX_CONCURRENT: z.coerce.number().int().min(1).max(20).default(4),
    // ED-25: how long a finished import keeps its rows (the cells of the file), samples and uploaded file.
    IMPORT_ROW_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    /**
     * M5-SNIPE-01 (ED-71): outbound HTTP to customer-supplied URLs (the Snipe-IT importer; webhooks, ED-74) refuses
     * private, loopback, link-local and metadata addresses. A self-hosted installation whose source sits on its own
     * network lists it here: comma-separated `host`, `host:port` (as written in the URL) or CIDR ranges
     * (`10.0.0.0/8`). Empty = no exception (the Cloud default).
     */
    OUTBOUND_PRIVATE_ALLOWLIST: z.string().max(2000).default(''),
    /**
     * M5-SNIPE-01: the TOTAL deadline of one outbound HTTP call (DNS, connect, headers and the whole body), in
     * milliseconds; a source dripping its answer cannot hold a request longer (security review 2026-12-16).
     */
    OUTBOUND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    /**
     * M5-HOOK-02 (ED-74): webhook deliveries. Time limit of one attempt (ms; 10 s), attempts before a delivery is
     * dead (8: about 24 hours with the backoff 1 min, 5 min, 25 min, about 2 h, then 7 h, each with +-20 % jitter),
     * the first backoff step (s; the steps grow five-fold up to 7 h; tests lower it), failed attempts in a row after
     * which the endpoint pauses itself (it also pauses when a delivery dies with nothing delivered since it began),
     * and how long a rotated-out secret still signs (hours).
     */
    WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
    WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(8),
    WEBHOOK_RETRY_BASE_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
    WEBHOOK_PAUSE_AFTER_FAILURES: z.coerce.number().int().min(1).max(10_000).default(50),
    WEBHOOK_SECRET_OVERLAP_HOURS: z.coerce.number().int().min(0).max(168).default(24),
    /**
     * ED-108: posts to Slack and Microsoft Teams channels. Attempts before a post is dead, and failed attempts in a row
     * after which the channel pauses itself. Time limit and backoff are the webhooks' (WEBHOOK_TIMEOUT_MS,
     * WEBHOOK_RETRY_BASE_SECONDS).
     */
    CHANNEL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
    CHANNEL_PAUSE_AFTER_FAILURES: z.coerce.number().int().min(1).max(1000).default(10),
    /** M5-SNIPE-02: the largest file the Snipe-IT importer downloads per attachment (bytes; the tenant cap still applies). */
    SNIPEIT_MAX_FILE_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(1024 * 1024 * 1024)
      .default(25 * 1024 * 1024),
    /**
     * Security review 2026-12-16: what one Snipe-IT run may stage (`app.snipeit_record`) whatever its plan allows. Hard
     * ceilings above the plan's own limits (records of one kind: the plan's import rows; staged bytes of the whole
     * organisation: its file storage): records of one run (1,000,000) and bytes staged by the organisation's runs
     * together (512 MiB). A run that goes past a limit fails with a plain sentence and its staging is kept until it is
     * cancelled or purged.
     */
    SNIPEIT_MAX_STAGED_RECORDS: z.coerce.number().int().min(100).max(10_000_000).default(1_000_000),
    SNIPEIT_MAX_STAGED_BYTES: z.coerce
      .number()
      .int()
      .min(1024 * 1024)
      .max(16 * 1024 * 1024 * 1024)
      .default(512 * 1024 * 1024),
    // M4-SHA-02 (ED-63): a full data-export archive is deleted this many days after it was written.
    DATA_EXPORT_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    /** ClamAV daemon (clamd, TCP). Without it uploads cannot be scanned; see SCAN_REQUIRED. */
    CLAMD_HOST: z.string().min(1).optional(),
    CLAMD_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
    CLAMD_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(600).default(120),
    /**
     * true (default): an upload stays `pending` until a scan says clean; with no scanner configured
     * it never leaves `pending`. false: without a scanner uploads are marked `clean` with
     * `scan_detail = scan-disabled` and an `attachment.scan_skipped` event (documented risk).
     */
    SCAN_REQUIRED: z.stringbool().default(true),

    /**
     * Which reverse proxies' `X-Forwarded-For` the API believes (see `trust-proxy.ts`): `false`
     * (default: nobody), a hop count, or a comma list of proxy IPs/CIDRs. Per-IP throttling and
     * audit rows use the resulting client address, so production must NOT leave this open.
     */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((value, ctx) => {
        try {
          return parseTrustProxy(value);
        } catch (err) {
          ctx.addIssue({ code: 'custom', message: (err as Error).message });
          return z.NEVER;
        }
      }),

    /** SMTP relay, e.g. `smtp://mailpit:1025` (dev) or `smtps://user:pass@smtp.example.com:465`. */
    SMTP_URL: z.string().min(1).optional(),
    /** RFC 5322 From header of every outgoing mail. */
    MAIL_FROM: z.string().min(3).default('Axemtra <no-reply@assettracker.local>'),

    /**
     * `scheduler` role only: owner role (app_owner), DIRECT to Postgres. Runs the single pg-boss
     * maintenance instance (supervise) and the owner-only maintenance jobs. Falls back to
     * MIGRATOR_DATABASE_URL.
     */
    MAINTENANCE_DATABASE_URL: postgresUrl.optional(),

    /** Self-hosted KeyProvider: 32-byte master key, base64. Prefer the *_FILE form (Docker secret). */
    MASTER_KEY: z.string().min(1).optional(),
    MASTER_KEY_FILE: z.string().min(1).optional(),
    MASTER_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,32}$/)
      .default('mk1'),
    /** Previous master key, kept while data keys are re-wrapped after a rotation. */
    MASTER_KEY_PREVIOUS: z.string().min(1).optional(),
    MASTER_KEY_PREVIOUS_FILE: z.string().min(1).optional(),
    MASTER_KEY_PREVIOUS_ID: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,32}$/)
      .optional(),

    /**
     * Postgres schema that holds pg-boss (default `pgboss`). Every role of one deployment must use
     * the same value. The e2e suite uses its own (`pgboss_e2e`) so it never competes with a running
     * compose worker for jobs.
     */
    JOBS_SCHEMA: z
      .string()
      .regex(/^[a-z_][a-z0-9_]{0,62}$/, 'must be a lower-case Postgres identifier')
      .default('pgboss'),
    /** Background jobs (pg-boss). Polling only: LISTEN/NOTIFY does not work behind PgBouncer. */
    JOBS_POLL_SECONDS: z.coerce.number().min(1).max(2).default(1),
    JOBS_LOCAL_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
    /** Max concurrently running jobs of one tenant per worker process (fairness). */
    JOBS_TENANT_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    JOBS_POOL_MAX: z.coerce.number().int().min(1).max(20).default(4),

    /** Outbox relay (worker role). */
    OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(2_000),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(8),

    /** Scheduler cron producers re-evaluate this often (jobs are deduplicated per time slot). */
    SCHEDULER_TICK_SECONDS: z.coerce.number().int().min(1).max(3600).default(15),

    /** Internal operations server: /metrics (all roles), /healthz and /readyz (worker, scheduler). */
    OPS_PORT: z.coerce.number().int().min(1).max(65535).default(9464),
    OPS_HOST: z.string().min(1).default('0.0.0.0'),
    OPS_ENABLED: z.stringbool().default(true),

    /** OpenTelemetry tracing is off unless an OTLP endpoint is configured. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
    OTEL_SERVICE_NAME: z.string().min(1).default('assettracker'),

    /**
     * Error tracking (M6-MON-01): the DSN of the GlitchTip project (Sentry-compatible), e.g.
     * `https://<key>@errors.example.com/1`. Unset or empty = off. Every role reports its unexpected errors (5xx
     * answers, failed jobs, crashes) without personal data (src/observability/error-reporting.ts).
     */
    SENTRY_DSN: z.url().optional(),
    /** The environment the events are filed under (`production`, `staging`); default NODE_ENV. */
    SENTRY_ENVIRONMENT: z.string().max(64).optional(),

    // --- authentication (M1-AUTH, src/auth) ---------------------------------------------------
    /** Base URL of the web app: invitation and password reset links are built from it. */
    WEB_BASE_URL: z.url().default('http://localhost:3001'),
    /** `<slug>.<suffix>` hostnames identify a tenant (vanity host); a host that disagrees with the credential's tenant is refused. */
    TENANT_HOST_SUFFIX: z.string().min(1).optional(),
    /**
     * Session cookie: `true` (default) = `__Host-at_session` with `Secure`. `false` = `at_session` without `Secure`, so a
     * browser keeps it over plain HTTP from a LAN address (http://192.168.x.y:3001): browsers accept a `Secure`
     * cookie over HTTP only on localhost. Local development only; refused when NODE_ENV=production (ED-30).
     */
    SESSION_COOKIE_SECURE: z.stringbool().default(true),
    /** A browser session ends after this long without activity... */
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
    /** ...and, regardless of activity, after this long. */
    SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(720).default(12),
    /**
     * Failed sign-ins (or re-authentications) per account (hashed email) FROM ONE ADDRESS within the window before
     * `429 account-locked` for that account at that address (AT-009, ED-68): a stranger cannot lock the owner out.
     */
    LOGIN_MAX_FAILURES_PER_ACCOUNT: z.coerce.number().int().min(1).max(1000).default(5),
    /** Failed sign-ins per account from EVERY address together within the window before `429 account-locked` everywhere (AT-009). */
    LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES: z.coerce
      .number()
      .int()
      .min(1)
      .max(100_000)
      .default(50),
    /**
     * M5-API-02 (ED-75): requests per minute an organisation's API keys may make together (a fixed one-minute
     * window, counted in PostgreSQL so every api instance shares it), then `429 too-many-requests`. `0` = no limit
     * (the self-hosted default: set it to 0 there). An organisation's own limit (`cli tenant:api-limit`) comes first.
     * Cloud tiers once plans exist (M6): Free 60, Starter 120, Pro 600.
     */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).max(1_000_000).default(120),
    /**
     * Count signed-in people too (browser and phone) against the same per-organisation limit. Off by default
     * (ED-75): the limit is for scripts and integrations; people are covered by the sign-in throttles.
     */
    RATE_LIMIT_SESSIONS: z.stringbool().default(false),
    /** Scan resolves that match nothing, per signed-in principal and throttle window, before `429` (M2-TAG-01). */
    SCAN_RESOLVE_MAX_MISSES: z.coerce.number().int().min(1).max(100_000).default(60),
    /** Failed attempts per client IP before `429 too-many-requests`. */
    LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().min(1).max(10_000).default(30),
    /**
     * Invalid credentials (an unknown or revoked API key, session cookie or phone access token) per client IP and
     * minute, per api instance, before `429 too-many-requests` (independent security review 2026-12-16, L1). Each
     * address writes at most one `identity.security_event` row of a kind a minute, plus one with the count of the rest.
     */
    AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE: z.coerce
      .number()
      .int()
      .min(1)
      .max(1_000_000)
      .default(120),
    /** Sliding throttling window: the limits count failures in any window of this length; a lock ends this long after the last failure. */
    AUTH_THROTTLE_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    /** argon2id parameters (OWASP minimum: m=19 MiB, t=2, p=1). Lower them only in tests. */
    ARGON2_MEMORY_KIB: z.coerce.number().int().min(8).max(1_048_576).default(19_456),
    ARGON2_TIME_COST: z.coerce.number().int().min(1).max(20).default(2),
    ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(16).default(1),
    /** Optional online breached-password check (HIBP k-anonymity range API; only a 5-char hash prefix leaves the server). */
    BREACHED_PASSWORD_ONLINE: z.stringbool().default(false),
    BREACHED_PASSWORD_API_URL: z.url().default('https://api.pwnedpasswords.com/range'),
    INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
    /**
     * Mobile app sign-in (M3-AUTH-01, ED-44): lifetime of a bearer access token, of an unused refresh token (the
     * phone stays signed in while it refreshes at least this often) and the hard end of a phone's sign-in.
     */
    MOBILE_ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    MOBILE_REFRESH_IDLE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    MOBILE_SESSION_ABSOLUTE_DAYS: z.coerce.number().int().min(1).max(730).default(90),
    /** The first-party mobile client and the redirect URIs it may name (comma list); others are `invalid-client`. */
    MOBILE_CLIENT_ID: z
      .string()
      .regex(/^[a-z0-9][a-z0-9._-]{2,63}$/)
      .default('assettracker-mobile'),
    MOBILE_REDIRECT_URIS: z.string().min(1).default('assettracker://auth/callback'),
    /** Oldest app version this server works with (`GET /v1/capabilities`); older apps are told to update. */
    MOBILE_MIN_APP_VERSION: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .default('0.3.1'),
    /**
     * Newest app version released (ED-56): an app older than this (but not older than the minimum) shows a
     * gentle "A newer version is available" banner. Unset: no banner.
     */
    MOBILE_LATEST_APP_VERSION: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .optional(),
    /**
     * 0.8.5 (ED-93, lawyer brief F-7): the "New sign-in" email. A sign-in from a device (browser device cookie, phone
     * device id) not seen for the person in this many days mails them; at most this many such mails a person an hour
     * (0 = the email is off).
     */
    NEW_LOGIN_KNOWN_DEVICE_DAYS: z.coerce.number().int().min(1).max(730).default(90),
    NEW_LOGIN_MAILS_PER_HOUR: z.coerce.number().int().min(0).max(20).default(3),
    /** Issuer shown in authenticator apps. */
    TOTP_ISSUER: z.string().min(1).max(60).default('Axemtra'),

    // --- operator console (M4-TOPS-01, ED-58, src/operator) -----------------------------------
    /**
     * The operator console's own role (`app_operator`: control-plane tables only, never tenant data) and pool,
     * through PgBouncer like DATABASE_URL. `api` role only. Unset: the console is off (its routes answer 404).
     */
    OPERATOR_DATABASE_URL: postgresUrl.optional(),
    /** An operator session ends after this long without activity (short on purpose)... */
    OPERATOR_SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    /** ...and, regardless of activity, after this long. */
    OPERATOR_SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(12).default(4),

    /**
     * The console's Settings (ED-101, src/service-settings): how often every process (api, worker, scheduler) reads
     * them again, through OPERATOR_DATABASE_URL. What is set there takes the place of SMTP_URL, MAIL_FROM,
     * SUPPORT_EMAIL, SIGNUP_ENABLED, BILLING_SUPPLIER_*, the *_OIDC_* keys and the S3_* storage (ED-102). 0: never
     * read, the environment always applies (tests only, refused when NODE_ENV=production). Unset: 20, and 0 when
     * NODE_ENV=test (the test files share one database, and one that changes the settings must not change the
     * others'). See {@link settingsRefreshSeconds}.
     */
    SERVICE_SETTINGS_REFRESH_SECONDS: z.coerce.number().int().min(0).max(60).optional(),

    // --- per-organisation usage (M6-TOPS-03, ED-96, src/usage) -----------------------------------
    /**
     * Count each organisation's requests, errors, latency and jobs in memory and add them to the hourly usage rows
     * (the console's Usage) every USAGE_FLUSH_SECONDS, through OPERATOR_DATABASE_URL (api, worker, scheduler). Off
     * without OPERATOR_DATABASE_URL. No personal data is recorded (docs/legal/data-inventory.md).
     */
    USAGE_RECORDING: z.stringbool().default(true),
    USAGE_FLUSH_SECONDS: z.coerce.number().int().min(5).max(600).default(60),
    /**
     * Opt-in: the api's `/metrics` (internal ops port) shows the requests and 5xx answers of the last 24 hours of the
     * top N organisations, labelled by tenant id only (never a name). 0 = off (the default): `tenant_id` stays out of
     * every metric label. At most 50 (cardinality, docs/engineering/monitoring.md).
     */
    USAGE_METRICS_TOP_N: z.coerce.number().int().min(0).max(50).default(0),

    // --- plans and self-service sign-up (M6, ED-77, ED-78) ------------------------------------
    /**
     * Public self-service sign-up (`/v1/signup`). Unset: on in development and tests, OFF when NODE_ENV=production
     * (the founder switches it on at the Cloud launch). See {@link signupEnabled}.
     */
    SIGNUP_ENABLED: z.stringbool().optional(),
    /**
     * Card plans (ED-85, plan decision 36): the payment providers are managed by the operator in the console (keys
     * encrypted in the database, never in the environment). This setting is only a switch: `none` turns online
     * checkout off; `fake` (and unset outside production) adds a built-in placeholder provider used when no provider
     * of the console routes (development and tests only: refused when NODE_ENV=production); `razorpay` is the value of
     * 0.6.x and now means the same as unset (the console's providers; the RAZORPAY_* keys are no longer read by the
     * api, see `cli billing:provider-import-env`).
     */
    PAYMENT_PROVIDER: z.enum(['none', 'fake', 'razorpay']).optional(),
    /**
     * Development and tests only (ED-85): `cli billing:provider-import-env` copies these into a provider of the
     * console (encrypted), and `apps/api/scripts/razorpay-live-test.mjs` reads them. The api itself never reads them.
     */
    RAZORPAY_KEY_ID: z
      .string()
      .regex(/^rzp_[A-Za-z0-9_]{6,60}$/, 'must be a Razorpay key id (it starts with rzp_)')
      .optional(),
    RAZORPAY_KEY_SECRET: z.string().min(8).max(200).optional(),
    RAZORPAY_KEY_SECRET_FILE: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(8).max(200).optional(),
    RAZORPAY_WEBHOOK_SECRET_FILE: z.string().min(1).optional(),
    /**
     * The API's public address as the payment providers call it (ED-85): the operator console shows each provider's
     * webhook URL as `<this>/v1/billing/webhooks/<provider id>`. Unset: WEB_BASE_URL (the web and the API share an
     * origin behind the edge).
     */
    API_PUBLIC_URL: z.url().optional(),
    /** Razorpay's API (tests and the fake Razorpay server only; https://api.razorpay.com in every real use). */
    RAZORPAY_API_BASE_URL: z.url().default('https://api.razorpay.com'),
    /**
     * Tests and the fake PayU server only (ED-85 phase 2): one base for PayU's hosted checkout (`<base>/_payment`) and
     * server API (`<base>/merchant/postservice.php?form=2`). Unset in every real use: the provider's mode decides
     * (test: test.payu.in; live: secure.payu.in and info.payu.in).
     */
    PAYU_BASE_URL: z.url().optional(),
    /**
     * Cashfree's Payment Gateway API (tests and the fake Cashfree server only). Unset in every real use: a provider in
     * test mode calls https://sandbox.cashfree.com/pg, one in live mode https://api.cashfree.com/pg.
     */
    CASHFREE_API_BASE_URL: z.url().optional(),
    /**
     * Paddle Billing's API (ED-89; tests and the fake Paddle server only). Unset in every real use: a provider in test
     * mode calls https://sandbox-api.paddle.com, one in live mode https://api.paddle.com.
     */
    PADDLE_API_BASE_URL: z.url().optional(),
    /**
     * Stripe's API (ED-99; tests and the fake Stripe server only). Unset in every real use: test and live mode both
     * call https://api.stripe.com (the key says which).
     */
    STRIPE_API_BASE_URL: z.url().optional(),
    /**
     * Renewals (ED-85): a renewal charge on a saved payment method is requested this many hours before the renewal
     * date. India's e-mandate rules need a pre-debit notification at least 24 hours before the debit, and Razorpay
     * debits a card mandate about 36 hours after the request: 48 leaves a margin.
     */
    BILLING_DEBIT_LEAD_HOURS: z.coerce.number().int().min(25).max(240).default(48),
    /**
     * A renewal above the limit of automatic debits (RBI: INR 15,000, `BILLING_AFA_LIMIT_MINOR`) needs the customer's
     * own authentication: "Approve your renewal" is mailed this many days before the renewal date.
     */
    BILLING_APPROVAL_LEAD_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    /**
     * 0.8.3 (ED-88 amendment): the offline IP-to-country database of the location evidence of a payment, DB-IP's
     * "IP to Country Lite" CSV (plain or .gz; CC BY 4.0, `scripts/ops/ip-country-update.mjs` downloads it). Unset: the
     * client address's country is unknown and the card's country decides alone.
     */
    IP_COUNTRY_DB: z.string().min(1).optional(),
    /**
     * The customer's country for routing and currency while it has no billing details (a sign-up, an organisation that
     * never entered them): the Cloud cell's country (ED-85). ISO 3166-1 alpha-2.
     */
    BILLING_DEFAULT_COUNTRY: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .default('IN'),
    /** The largest renewal charged without the customer (minor units of INR; RBI e-mandate limit, INR 15,000). */
    BILLING_AFA_LIMIT_MINOR: z.coerce.number().int().min(0).default(INR_AUTO_DEBIT_LIMIT_MINOR),
    /** Hours after a failed renewal charge before each new attempt (comma list; the attempts stop with the grace). */
    BILLING_RETRY_HOURS: z
      .string()
      .regex(/^\d{1,3}(,\d{1,3})*$/)
      .default('48,72'),
    /**
     * Our GST tax invoices (ED-85): the supplier's legal name, address, GSTIN, CIN (Companies Act s.12: on our bills;
     * no line while unset) and GST state code (two digits: the place of supply decides CGST + SGST or IGST).
     * Placeholders until the founder enters them (FOUNDER-TODO).
     */
    BILLING_SUPPLIER_LEGAL_NAME: z
      .string()
      .min(1)
      .max(200)
      .default('Supplier legal name not set (BILLING_SUPPLIER_LEGAL_NAME)'),
    BILLING_SUPPLIER_ADDRESS: z
      .string()
      .min(1)
      .max(400)
      .default('Supplier address not set (BILLING_SUPPLIER_ADDRESS)'),
    BILLING_SUPPLIER_GSTIN: z
      .string()
      .regex(/^[0-9]{2}[A-Z0-9]{13}$/, 'must be a 15-character GSTIN')
      .optional(),
    BILLING_SUPPLIER_CIN: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CIN_PATTERN, 'must be a 21-character CIN')
      .optional(),
    BILLING_SUPPLIER_STATE_CODE: z
      .string()
      .regex(/^[0-9]{2}$/)
      .optional(),
    /** The SAC of the service on the invoices (998314: IT infrastructure and network management, hosting). */
    BILLING_SAC_CODE: z
      .string()
      .regex(/^[0-9]{4,8}$/)
      .default('998314'),
    /** GST rate in basis points (1800 = 18 %). */
    BILLING_GST_RATE_BP: z.coerce.number().int().min(0).max(10000).default(GST_RATE_BP),
    /**
     * An export of services (a customer outside India paying from abroad: Razorpay international cards, Stripe) is
     * invoiced zero-rated under a Letter of Undertaking (true, the default: "without payment of IGST"), or, without a
     * LUT filed for the financial year, with IGST paid on it (false: the IGST is taken out of the price the customer
     * paid, which does not change, and is claimed back as a refund). The founder's accountant confirms which (ED-99).
     */
    BILLING_EXPORT_UNDER_LUT: z.stringbool().default(true),
    /** Invoice and credit-note number prefixes (`AT/2627/00001`; GST allows 16 characters). */
    BILLING_INVOICE_PREFIX: z
      .string()
      .regex(/^[A-Z0-9]{1,4}$/)
      .default('AT'),
    BILLING_CREDIT_NOTE_PREFIX: z
      .string()
      .regex(/^[A-Z0-9]{1,4}$/)
      .default('CN') /**
     * Days a card plan keeps working after a renewal payment failed (or the subscription was halted, cancelled or
     * completed) before the Free limits apply (ED-79; the organisation's Administrators are told at once).
     */,
    BILLING_PAYMENT_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(7),
    /**
     * "Delete my account" (M6-MOBL-02, ED-80): days between a deleted account being switched off and its personal
     * data being erased by the scheduler (the person can cancel with the link in the mail meanwhile), and how long
     * the confirmation link of a login in another organisation ("all my logins") works.
     */
    ACCOUNT_DELETION_GRACE_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    ACCOUNT_DELETION_CONFIRM_HOURS: z.coerce.number().int().min(1).max(168).default(72),
    /**
     * Organisation lifecycle (M6-TOPS-02, ED-94): days between an operator's Cancel organisation and the scheduler's
     * purge of everything of it (the operator may choose a longer one per cancellation, up to 365; never shorter than
     * {@link MIN_CANCEL_RETENTION_DAYS}), and the days before
     * the purge on which the Administrators get the last notice.
     */
    ORGANISATION_CANCEL_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(MIN_CANCEL_RETENTION_DAYS)
      .max(365)
      .default(30),
    ORGANISATION_PURGE_NOTICE_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    /**
     * The storage clean-up after 12 months over the plan (M6-TOPS-05, ED-94): OFF until the Terms of Service state the
     * rule (F-11, the lawyer). Off, nothing is warned about and nothing is removed.
     */
    STORAGE_CLEANUP_ENABLED: z.stringbool().default(false),
    /**
     * The support console (M6-TOPS-04, ED-82): the longest one support session lasts (it never outlives the
     * organisation's grant either).
     */
    SUPPORT_SESSION_MINUTES: z.coerce.number().int().min(5).max(240).default(60),
    /**
     * Help and support (M6-TOPS-06, ED-83): where a Contact support message is sent (the reference, the organisation,
     * the person, the plan and the message). Defaults to the address the web and the phone app show
     * (`SUPPORT_EMAIL` of @assettracker/schemas, `support@axemtra.com`).
     */
    SUPPORT_EMAIL: z.email().max(254).default(SUPPORT_EMAIL),
    /** Contact support messages one person may send in an hour (`429 too-many-requests` after that). */
    SUPPORT_REQUESTS_PER_HOUR: z.coerce.number().int().min(1).max(100).default(5),
    /**
     * Push notifications on the phone (M6-MOBL-03, ED-95; Cloud only). Off unless `true`: the phone app hides the
     * setting (`GET /v1/auth/push-device` says `available: false`), a registration is refused, nothing is queued or
     * sent. On: the worker sends through Expo's push service.
     */
    PUSH_ENABLED: z.stringbool().default(false),
    /**
     * Expo's push API (`<base>/send`, `<base>/getReceipts`). Tests and the fake Expo server only; unset in every real
     * use (https://exp.host/--/api/v2/push).
     */
    EXPO_PUSH_API_URL: z.url().default('https://exp.host/--/api/v2/push'),
    /**
     * Optional (ED-95): an Expo access token with "enhanced push security" switched on for the project, so only our
     * worker can send to the app's push tokens. Sent as `Authorization: Bearer`. `EXPO_ACCESS_TOKEN_FILE` reads it from
     * a file (a secret mounted by the platform).
     */
    EXPO_ACCESS_TOKEN: z.string().min(8).max(500).optional(),
    EXPO_ACCESS_TOKEN_FILE: z.string().min(1).optional(),

    // --- Sign in with Google / Microsoft (ED-98) ----------------------------------------------
    /**
     * The OAuth client of the Google Cloud project (Google Auth Platform > Clients, type "Web application"). A
     * provider is offered only when both its client id and its secret are set (`_FILE`: the secret from a file).
     * The redirect URI to register is `<WEB_BASE_URL>/auth/callback/google/`.
     */
    GOOGLE_OIDC_CLIENT_ID: z.string().min(8).max(300).optional(),
    GOOGLE_OIDC_CLIENT_SECRET: z.string().min(8).max(500).optional(),
    GOOGLE_OIDC_CLIENT_SECRET_FILE: z.string().min(1).optional(),
    /**
     * The Microsoft Entra app registration (multi-tenant). Redirect URI `<WEB_BASE_URL>/auth/callback/microsoft/`.
     * `MICROSOFT_OIDC_TENANT`: `common` (work, school and personal accounts; the default), `organizations` (work and
     * school only), `consumers` (personal only) or one directory's id.
     */
    MICROSOFT_OIDC_CLIENT_ID: z.string().min(8).max(300).optional(),
    MICROSOFT_OIDC_CLIENT_SECRET: z.string().min(8).max(500).optional(),
    MICROSOFT_OIDC_CLIENT_SECRET_FILE: z.string().min(1).optional(),
    MICROSOFT_OIDC_TENANT: z
      .string()
      .regex(
        /^(common|organizations|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
        'common, organizations, consumers or a directory (tenant) id',
      )
      .default('common'),
    /**
     * Tests and the fake provider only (`test/support/fake-oidc.ts`): `<base>/authorize`, `<base>/token` and
     * `<base>/jwks` instead of the provider's published endpoints. Unset in every real use.
     */
    GOOGLE_OIDC_ENDPOINT_BASE: z.url().optional(),
    MICROSOFT_OIDC_ENDPOINT_BASE: z.url().optional(),
    /**
     * The App Review demo organisation (M6-MOBL-01, ED-95): its slug, for `cli demo:review-tenant` and the scheduler's
     * nightly reset. Unset: no nightly reset (the CLI then takes `--slug`, default `app-review`).
     */
    APP_REVIEW_TENANT_SLUG: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
      .optional(),
    /** The scheduler resets the App Review demo organisation every night (03:00 UTC) when `true`. */
    APP_REVIEW_NIGHTLY_RESET: z.stringbool().default(false),
    /**
     * The soft asset limit of paid card plans (ED-77 founder question 3, ED-79): over the plan's active-asset limit, a
     * Starter or Pro organisation paid by card may keep adding for this many days (0 = a hard limit), up to
     * `PLAN_SOFT_LIMIT_PERCENT` % above the limit. Free and invoiced plans keep the hard limit.
     */
    PLAN_SOFT_LIMIT_DAYS: z.coerce.number().int().min(0).max(90).default(30),
    PLAN_SOFT_LIMIT_PERCENT: z.coerce.number().int().min(0).max(100).default(20),
    /**
     * Plan limits (ED-81): days between the Administrators' notice that a smaller plan keeps the audit log for less
     * time and the first purge at that shorter retention.
     */
    AUDIT_RETENTION_NOTICE_DAYS: z.coerce.number().int().min(0).max(365).default(30),
    /**
     * Paid but unfinished sign-ups (ED-79 question 5, ED-81): days after a payment whose organisation was never
     * created before the daily sweep cancels the Razorpay subscription; `auto` then refunds the payment through
     * Razorpay, `manual` leaves the refund to the operators (a task in the operator console).
     */
    BILLING_UNFINISHED_SIGNUP_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    BILLING_UNFINISHED_REFUND: z.enum(['auto', 'manual']).default('auto'),
    /**
     * AUDIT B.102: hours an unpaid first checkout stays payable. After it the checkout is expired (the hourly renewals
     * job marks it; Cashfree's subscription is cancelled) and a payment that still arrives is refunded automatically,
     * so an old checkout can never be paid at an old price.
     */
    BILLING_CHECKOUT_EXPIRY_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    /**
     * AUDIT B.102: requests one address may send to the public payment URLs (`/v1/billing/webhooks/*`,
     * `/v1/billing/checkout-return/*`) in a throttle window (`AUTH_THROTTLE_WINDOW_MINUTES`, 15) before `429`. Generous:
     * a provider sends a few webhooks per payment (3,000 in 15 minutes is more than three a second, all day).
     */
    BILLING_PUBLIC_MAX_PER_IP: z.coerce.number().int().min(1).max(1_000_000).default(3000),
    /**
     * 0.8.1: the public website's origin(s), comma-separated (`https://axemtra.com,https://www.axemtra.com`):
     * the public price list (`GET /v1/public/prices`) answers CORS (`Access-Control-Allow-Origin`) to these only, so
     * the website (another origin, a static export with no server) reads the prices the app charges. Each entry is a
     * URL; only its origin counts. Default: the website's development server.
     */
    SITE_URL: z
      .string()
      .default('http://localhost:3005')
      .refine(
        (v) =>
          v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .every((s) => URL.canParse(s) && /^https?:$/.test(new URL(s).protocol)),
        'a comma-separated list of http(s) URLs',
      ),
    /** Days after a contract's end (without renewal) before the Free limits apply; an organisation may have its own. */
    PLAN_GRACE_DAYS: z.coerce.number().int().min(0).max(365).default(14),
    /** Days before a contract's end on which the operators are reminded (comma list). */
    PLAN_REMINDER_DAYS: z
      .string()
      .regex(/^\d{1,3}(,\d{1,3})*$/)
      .default('30,7'),
    /** How long an api instance keeps an organisation's plan before reading it again (0 = every time). */
    ENTITLEMENTS_CACHE_SECONDS: z.coerce.number().int().min(0).max(3600).default(30),
    /** Sign-ups (and verification mails) a day from one address, and for one email. */
    SIGNUP_MAX_PER_IP_PER_DAY: z.coerce.number().int().min(1).max(100_000).default(20),
    SIGNUP_MAX_PER_EMAIL_PER_DAY: z.coerce.number().int().min(1).max(1000).default(5),
    /** Organisations created a day by one email, and from one address (plan decision 30, M6-TOPS-03). */
    SIGNUP_ORGS_PER_EMAIL_PER_DAY: z.coerce.number().int().min(1).max(1000).default(3),
    SIGNUP_ORGS_PER_IP_PER_DAY: z.coerce.number().int().min(1).max(100_000).default(5),
    /** How long a verification link works. */
    SIGNUP_LINK_HOURS: z.coerce.number().int().min(1).max(168).default(48),
    /**
     * Days a verified sign-up waits for its second step (create an organisation or join one), counted from the first
     * opening of its link (ED-78, 2026-12-09); also how long a request for an operator's approval waits.
     */
    SIGNUP_FINISH_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    /** A sign-up form sent back sooner than this after it was shown is taken as a robot's (0 = no timing check). */
    SIGNUP_MIN_FORM_SECONDS: z.coerce.number().int().min(0).max(600).default(3),

    APP_VERSION: z.string().min(1).optional(),
    GIT_SHA: z.string().min(1).default('dev'),
  })
  .superRefine((env, ctx) => {
    if (
      env.MOBILE_LATEST_APP_VERSION &&
      !versionAtLeast(env.MOBILE_LATEST_APP_VERSION, env.MOBILE_MIN_APP_VERSION)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MOBILE_LATEST_APP_VERSION'],
        message: 'must not be older than MOBILE_MIN_APP_VERSION',
      });
    }
    if (env.NODE_ENV === 'production' && !env.SESSION_COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_COOKIE_SECURE'],
        message:
          'false is for local development only and is refused when NODE_ENV=production (serve the app over HTTPS)',
      });
    }
    if (env.NODE_ENV === 'production' && env.SERVICE_SETTINGS_REFRESH_SECONDS === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['SERVICE_SETTINGS_REFRESH_SECONDS'],
        message:
          "0 ignores the operator console's settings: tests only, refused when NODE_ENV=production",
      });
    }
    if (env.NODE_ENV === 'production' && env.PAYMENT_PROVIDER === 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message:
          'fake activates paid plans without payment: development and tests only, refused when NODE_ENV=production',
      });
    }
    for (const p of ['GOOGLE', 'MICROSOFT'] as const) {
      if (env.NODE_ENV === 'production' && env[`${p}_OIDC_ENDPOINT_BASE`]) {
        ctx.addIssue({
          code: 'custom',
          path: [`${p}_OIDC_ENDPOINT_BASE`],
          message:
            'points the sign-in at a fake provider: tests only, refused when NODE_ENV=production',
        });
      }
    }
    for (const name of ['STORAGE_R2_ENDPOINT_BASE', 'STORAGE_S3_ENDPOINT_BASE'] as const) {
      if (env.NODE_ENV === 'production' && env[name]) {
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message:
            "points the operator console's storage at a stand-in: tests only, refused when NODE_ENV=production",
        });
      }
    }
    if (env.APP_ROLE === 'migrate') {
      if (!env.MIGRATOR_DATABASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['MIGRATOR_DATABASE_URL'],
          message: 'required when APP_ROLE=migrate',
        });
      }
    } else {
      if (!env.DATABASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: `required when APP_ROLE=${env.APP_ROLE}`,
        });
      }
      if ((env.APP_ROLE === 'api' || env.APP_ROLE === 'scheduler') && !env.IDENTITY_DATABASE_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['IDENTITY_DATABASE_URL'],
          message:
            'required when APP_ROLE=api or scheduler (the sign-in role app_identity, through PgBouncer; docs/engineering/database-roles.md)',
        });
      }
      if (
        env.APP_ROLE === 'scheduler' &&
        !env.MAINTENANCE_DATABASE_URL &&
        !env.MIGRATOR_DATABASE_URL
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['MAINTENANCE_DATABASE_URL'],
          message: 'required when APP_ROLE=scheduler (owner role, direct connection)',
        });
      }
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

/** How often the operator console's settings are read again (ED-101); 0: never. */
export const settingsRefreshSeconds = (
  config: Pick<AppConfig, 'SERVICE_SETTINGS_REFRESH_SECONDS' | 'NODE_ENV'>,
): number => config.SERVICE_SETTINGS_REFRESH_SECONDS ?? (config.NODE_ENV === 'test' ? 0 : 20);

/** Self-service sign-up is open (ED-78): `SIGNUP_ENABLED`, else on outside production. */
export function signupEnabled(config: Pick<AppConfig, 'SIGNUP_ENABLED' | 'NODE_ENV'>): boolean {
  return config.SIGNUP_ENABLED ?? config.NODE_ENV !== 'production';
}

/**
 * How online checkout works on this server (ED-85): `none` = switched off; `console` = only the providers the
 * operator added in the console; `console+fake` = those, and the built-in fake provider when none of them routes
 * (development and tests: `PAYMENT_PROVIDER=fake`, or unset outside production).
 */
export function paymentMode(
  config: Pick<AppConfig, 'PAYMENT_PROVIDER' | 'NODE_ENV'>,
): 'none' | 'console' | 'console+fake' {
  if (config.PAYMENT_PROVIDER === 'none') return 'none';
  // `fake` is refused at start-up in production (envSchema); never assume it there.
  if (config.NODE_ENV === 'production') return 'console';
  if (config.PAYMENT_PROVIDER === 'razorpay') return 'console';
  return 'console+fake';
}

/** The reminder days of PLAN_REMINDER_DAYS, largest first, without duplicates. */
export function planReminderDays(config: Pick<AppConfig, 'PLAN_REMINDER_DAYS'>): number[] {
  return [...new Set(config.PLAN_REMINDER_DAYS.split(',').map(Number))].sort((a, b) => b - a);
}

/**
 * The public website's address: the first entry of SITE_URL, without a trailing slash. The invitation mail links the
 * Terms of Service and the Privacy policy on it (0.8.6, lawyer brief F-6).
 */
export function siteUrl(config: Pick<AppConfig, 'SITE_URL'>): string {
  const first = config.SITE_URL.split(',')
    .map((s) => s.trim())
    .find(Boolean)!;
  return first.replace(/\/+$/, '');
}

/** The origins of SITE_URL (`https://axemtra.com`), for the public price list's CORS answer. */
export function siteOrigins(config: Pick<AppConfig, 'SITE_URL'>): string[] {
  return [
    ...new Set(
      config.SITE_URL.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => new URL(s).origin),
    ),
  ];
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** Validates an environment (defaults to process.env) and returns typed config, or throws. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  // Treat empty strings (common in compose/.env files) as unset so defaults apply.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(env)'}: ${i.message}`),
    );
  }
  return result.data;
}
