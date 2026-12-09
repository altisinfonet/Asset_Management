import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AuthService,
  type ClientInfo,
  PasswordService,
  SecurityLogService,
  ThrottleService,
} from '../auth/index.js';
import {
  checkoutUnavailable,
  ControlPlaneMailer,
  PAYMENT_PROVIDER,
  type PaymentProvider,
  recordFunnel,
  writeCardPlan,
} from '../billing/index.js';
import { bootstrapTenant, slugify } from '../bootstrap/bootstrap-tenant.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, signupEnabled } from '../config/env.js';
import {
  type CardPlanKey,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
} from '../control-plane/index.js';
import { generateToken, hashToken, IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { asBytes, TenancyService } from '../tenancy/index.js';

const DAY_MS = 86_400_000;
/** A form older than this is refused with a field error (the person reloads the page). */
const FORM_MAX_AGE_MS = DAY_MS;
const FORM_CONTEXT = 'signup:form';
/** Lookups of sign-up links per address per throttle window (like invitation links). */
const TOKEN_ENDPOINT_MAX_PER_IP = 60;
/** Ended sign-ups are deleted this long after they ended. */
const KEEP_ENDED_DAYS = 30;

export interface SignupInput {
  display_name: string;
  email: string;
  password: string;
  organisation_name: string;
  form_token: string;
  website?: string;
}

interface SignupRow {
  id: string;
  email: string;
  display_name: string;
  organisation_name: string;
  password_hash: string | null;
  status: string;
  expires_at: Date;
  verified_at: Date | null;
  ip: string | null;
}

const ROW_SELECT = {
  id: true,
  email: true,
  display_name: true,
  organisation_name: true,
  password_hash: true,
  status: true,
  expires_at: true,
  verified_at: true,
  ip: true,
} as const;

const accepted = (email: string) => ({ status: 'verification_sent' as const, email });

/**
 * Public self-service sign-up (M6-TOPS-01, the organisation limits of M6-TOPS-03; ED-78).
 *
 *  - `POST /v1/signup` records a request (`identity.signup_request`: the password hashed, the link's SHA-256) and mails
 *    a link; nothing else exists until the email is verified. The answer never says whether the address has an
 *    account. Robots (a filled honeypot, a form sent back within seconds of being shown) get the same answer and
 *    nothing is sent; their attempts go to the security log.
 *  - Limits per day, counted from the requests themselves: sign-ups and mails per address and per email; organisations
 *    created per email and per address. Refusals are `429` and go to the security log.
 *  - `POST /v1/signup/verify` creates the organisation through the tenant bootstrap (the one code path of the CLI and
 *    the operator console) on the Free plan, the person its active Administrator (their invitation accepted at once
 *    with the password chosen), and signs them in; the set-up guide opens. ONE Free organisation per person
 *    (decision 30): an email that already created a Free organisation needs a paid plan (`/checkout`, the fake
 *    provider in development) or an operator's approval (`/approval-request`, then the console).
 *  - Mails go straight to the mail transport, after the request committed: there is no organisation yet to queue them
 *    under (`mail.send` is per organisation). A failure is logged; the person can send the link again.
 *
 * Every table here is a control-plane table of the sign-in role (`app_identity`); the tenant side is the bootstrap.
 */
@Injectable()
export class SignupService {
  private readonly logger = new Logger(SignupService.name);

  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    private readonly mailer: ControlPlaneMailer,
    @Inject(ENTITLEMENT_SOURCE) private readonly entitlements: EntitlementSource,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private assertEnabled(): void {
    if (!signupEnabled(this.config)) {
      throw new ApiProblem({
        code: 'signup-disabled',
        detail: 'Sign-up is closed on this server. Ask us to create your organisation.',
      });
    }
  }

  // ----------------------------------------------------------------------------------- the form

  async status() {
    if (!signupEnabled(this.config)) return { enabled: false, form_token: null };
    return { enabled: true, form_token: await this.formToken(Date.now()) };
  }

  /** A signed timestamp: when the form was shown (the timing check). Any api instance with the same key reads it. */
  async formToken(at: number): Promise<string> {
    const box = await this.secrets.encrypt(
      new TextEncoder().encode(JSON.stringify({ t: at })),
      FORM_CONTEXT,
    );
    return `ft.${Buffer.from(box).toString('base64url')}`;
  }

  /** When the form was shown, or null for a token that is not ours. */
  private async formShownAt(token: string): Promise<number | null> {
    if (!token.startsWith('ft.')) return null;
    try {
      const plain = await this.secrets.decrypt(
        new Uint8Array(Buffer.from(token.slice(3), 'base64url')),
        FORM_CONTEXT,
      );
      const t = (JSON.parse(new TextDecoder().decode(plain)) as { t?: unknown }).t;
      return typeof t === 'number' ? t : null;
    } catch {
      return null;
    }
  }

  // --------------------------------------------------------------------------------- the limits

  private tooMany(detail: string, retryAfter = 3600): ApiProblem {
    return new ApiProblem({
      code: 'too-many-requests',
      detail,
      headers: { 'Retry-After': String(retryAfter) },
    });
  }

  /** Sign-ups and mails a day per address and per email (M6-TOPS-01). */
  private async assertSendLimits(email: string, client: ClientInfo): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    const [counts] = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ by_email: number; by_ip: number }>>`
          select coalesce(sum(send_count) filter (where email = ${email}), 0)::int as by_email,
                 coalesce(sum(send_count) filter (where ${client.ip}::inet is not null and ip = ${client.ip}::inet), 0)::int as by_ip
            from identity.signup_request
           where coalesce(last_sent_at, created_at) > ${since}
             and (email = ${email} or (${client.ip}::inet is not null and ip = ${client.ip}::inet))`,
    );
    const reason =
      (counts?.by_email ?? 0) >= this.config.SIGNUP_MAX_PER_EMAIL_PER_DAY
        ? 'signup_email_daily_limit'
        : (counts?.by_ip ?? 0) >= this.config.SIGNUP_MAX_PER_IP_PER_DAY
          ? 'signup_ip_daily_limit'
          : null;
    if (reason) {
      await this.securityLog.record({
        eventType: 'throttled',
        subject: email,
        client,
        detail: { reason },
      });
      throw this.tooMany(
        'Too many sign-ups today from here or for this email. Try again tomorrow.',
      );
    }
  }

  /** Organisations created a day per email and per address (decision 30, M6-TOPS-03). */
  private async assertCreateLimits(row: SignupRow, client: ClientInfo): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    const ip = client.ip;
    const [counts] = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ by_email: number; by_ip: number }>>`
          select count(*) filter (where email = ${row.email})::int as by_email,
                 count(*) filter (where ${ip}::inet is not null and ip = ${ip}::inet)::int as by_ip
            from identity.signup_request
           where status = 'completed' and completed_at > ${since}
             and (email = ${row.email} or (${ip}::inet is not null and ip = ${ip}::inet))`,
    );
    const reason =
      (counts?.by_email ?? 0) >= this.config.SIGNUP_ORGS_PER_EMAIL_PER_DAY
        ? 'organisations_per_email_daily_limit'
        : (counts?.by_ip ?? 0) >= this.config.SIGNUP_ORGS_PER_IP_PER_DAY
          ? 'organisations_per_ip_daily_limit'
          : null;
    if (reason) {
      await this.securityLog.record({
        eventType: 'throttled',
        subject: row.email,
        client,
        detail: { reason },
      });
      throw this.tooMany(
        'Too many organisations were created today by this email or from here. Try again tomorrow.',
      );
    }
  }

  private async robot(email: string, client: ClientInfo, reason: string): Promise<void> {
    await this.securityLog.record({
      eventType: 'other',
      subject: email,
      client,
      detail: { reason },
    });
  }

  // ---------------------------------------------------------------------------------- sign up

  async signUp(input: SignupInput, client: ClientInfo) {
    this.assertEnabled();
    const email = input.email.trim().toLowerCase();
    // Robots get the same answer and nothing is sent.
    if (input.website && input.website.trim() !== '') {
      await this.robot(email, client, 'signup_honeypot');
      return accepted(email);
    }
    const shownAt = await this.formShownAt(input.form_token);
    if (shownAt === null) {
      await this.robot(email, client, 'signup_form_token_invalid');
      return accepted(email);
    }
    const age = Date.now() - shownAt;
    if (age < this.config.SIGNUP_MIN_FORM_SECONDS * 1000) {
      await this.robot(email, client, 'signup_too_fast');
      return accepted(email);
    }
    if (age > FORM_MAX_AGE_MS) {
      throw problem.validation(
        [
          {
            pointer: '/form_token',
            message: 'The form is too old: reload the page.',
            code: 'expired',
          },
        ],
        'The sign-up form expired.',
      );
    }
    const violation = await this.passwords.validate(input.password);
    if (violation) throw problem.validation([PasswordService.fieldError(violation)]);
    await this.assertSendLimits(email, client);

    const passwordHash = await this.passwords.hash(input.password);
    const token = generateToken();
    const expiresAt = new Date(Date.now() + this.config.SIGNUP_LINK_HOURS * 3_600_000);
    const now = new Date();
    await this.identity.tx(async (itx) => {
      // A newer sign-up of the same email replaces one that is still waiting for its link.
      const waiting = await itx.signup_request.findFirst({
        where: { email, status: 'pending', expires_at: { gt: now } },
        orderBy: { created_at: 'desc' },
        select: { id: true, send_count: true },
      });
      const data = {
        display_name: input.display_name.trim(),
        organisation_name: input.organisation_name.trim(),
        password_hash: passwordHash,
        token_hash: asBytes(hashToken(token)),
        expires_at: expiresAt,
        last_sent_at: now,
        ip: client.ip,
        user_agent: client.userAgent?.slice(0, 500) ?? null,
      };
      if (waiting) {
        await itx.signup_request.update({
          where: { id: waiting.id },
          data: { ...data, send_count: waiting.send_count + 1 },
          select: { id: true },
        });
      } else {
        const id = uuidv7();
        await itx.signup_request.create({ data: { id, email, ...data }, select: { id: true } });
        await recordFunnel(itx, 'signup_started', { signupId: id });
      }
      // Ended sign-ups do not stay (about 1 in 100 sign-ups clears the old ones).
      if (Math.random() < 0.01) await this.sweep(itx);
    });
    await this.mailVerification(
      email,
      input.display_name.trim(),
      input.organisation_name.trim(),
      token,
    );
    return accepted(email);
  }

  private async sweep(itx: Parameters<Parameters<IdentityDb['tx']>[0]>[0]): Promise<void> {
    await itx.$executeRaw`
      update identity.signup_request set status = 'expired', password_hash = null, token_hash = null
       where status in ('pending','needs_approval','approval_requested') and expires_at < now() - interval '1 day'`;
    await itx.$executeRaw`
      delete from identity.signup_request
       where status in ('completed','expired')
         and coalesce(completed_at, expires_at) < now() - make_interval(days => ${KEEP_ENDED_DAYS})`;
  }

  async resend(emailInput: string, client: ClientInfo) {
    this.assertEnabled();
    const email = emailInput.trim().toLowerCase();
    await this.assertSendLimits(email, client);
    const token = generateToken();
    const now = new Date();
    const row = await this.identity.tx(async (itx) => {
      const waiting = await itx.signup_request.findFirst({
        where: { email, status: 'pending', expires_at: { gt: now } },
        orderBy: { created_at: 'desc' },
        select: { id: true, send_count: true, display_name: true, organisation_name: true },
      });
      if (!waiting) return null;
      await itx.signup_request.update({
        where: { id: waiting.id },
        data: {
          token_hash: asBytes(hashToken(token)),
          expires_at: new Date(Date.now() + this.config.SIGNUP_LINK_HOURS * 3_600_000),
          last_sent_at: now,
          send_count: waiting.send_count + 1,
        },
        select: { id: true },
      });
      return waiting;
    });
    if (row) await this.mailVerification(email, row.display_name, row.organisation_name, token);
    return accepted(email);
  }

  // ---------------------------------------------------------------------------- the link's steps

  /** The sign-up of a link (throttled per address like invitation links); 404 / 410 otherwise. */
  private async byToken(token: string, client: ClientInfo): Promise<SignupRow> {
    const bucket = `signup-token:ip:${client.ip ?? 'unknown'}`;
    const wait = await this.throttle.blockedFor(bucket, TOKEN_ENDPOINT_MAX_PER_IP);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    const row = await this.identity.tx((itx) =>
      itx.signup_request.findUnique({
        where: { token_hash: asBytes(hashToken(token)) },
        select: ROW_SELECT,
      }),
    );
    if (!row || row.status === 'completed' || row.status === 'expired') {
      await this.throttle.hit(bucket);
      await this.securityLog.record({
        eventType: 'invitation_token_invalid',
        client,
        detail: { kind: 'signup' },
      });
      if (row?.status === 'expired') {
        throw new ApiProblem({
          code: 'token-expired',
          detail: 'This link has expired. Sign up again.',
        });
      }
      throw new ApiProblem({
        code: 'token-invalid',
        detail:
          'This link is not valid, or the organisation was already created. Sign in, or sign up again.',
      });
    }
    if (row.expires_at.getTime() <= Date.now()) {
      throw new ApiProblem({
        code: 'token-expired',
        detail: 'This link has expired. Sign up again.',
      });
    }
    if (!row.verified_at) {
      await this.identity.tx(async (itx) => {
        const marked = await itx.signup_request.updateMany({
          where: { id: row.id, verified_at: null },
          data: { verified_at: new Date() },
        });
        if (marked.count > 0) {
          await recordFunnel(itx, 'email_verified', { signupId: row.id });
        }
      });
    }
    return row as SignupRow;
  }

  /** Whether the email may create one more Free organisation: none yet, or an operator's approval not used. */
  private async freeAllowance(
    email: string,
  ): Promise<{ allowed: boolean; approvalId: string | null }> {
    return this.identity.tx(async (itx) => {
      const existing = await itx.tenant_plan.count({
        where: { signup_email: email, plan_key: 'free' },
      });
      if (existing === 0) return { allowed: true, approvalId: null };
      const approval = await itx.free_org_approval.findFirst({
        where: { email, used_at: null },
        orderBy: { approved_at: 'asc' },
        select: { id: true },
      });
      return { allowed: approval !== null, approvalId: approval?.id ?? null };
    });
  }

  async verify(token: string, client: ClientInfo) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    const allowance = await this.freeAllowance(row.email);
    if (!allowance.allowed) {
      const asked = row.status === 'approval_requested';
      if (!asked) {
        await this.identity.tx((itx) =>
          itx.signup_request.updateMany({
            where: { id: row.id, status: 'pending' },
            data: { status: 'needs_approval' },
          }),
        );
      }
      throw new ApiProblem({
        code: 'second-free-organisation',
        detail:
          'You already have a Free organisation. A second one needs a paid plan, or we can approve it for you.',
        extensions: {
          email: row.email,
          organisation_name: row.organisation_name,
          approval_requested: asked,
          checkout_available: this.provider.available,
        },
      });
    }
    await this.assertCreateLimits(row, client);
    return this.createOrganisation(row, client, { plan: 'free', approvalId: allowance.approvalId });
  }

  async requestApproval(token: string, client: ClientInfo) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    await this.identity.tx((itx) =>
      itx.signup_request.updateMany({
        where: { id: row.id, status: { in: ['pending', 'needs_approval', 'approval_requested'] } },
        data: { status: 'approval_requested', approval_requested_at: new Date() },
      }),
    );
    return { status: 'approval_requested' as const, email: row.email };
  }

  async checkout(token: string, plan: CardPlanKey, client: ClientInfo) {
    this.assertEnabled();
    if (!this.provider.available) throw checkoutUnavailable();
    const row = await this.byToken(token, client);
    await this.assertCreateLimits(row, client);
    const paid = await this.provider.checkout({ plan, email: row.email });
    return this.createOrganisation(row, client, { plan, reference: paid.reference });
  }

  /** After an operator approved a second Free organisation: a waiting sign-up of the email gets a fresh link. */
  async resumeAfterApproval(email: string): Promise<boolean> {
    const token = generateToken();
    const row = await this.identity.tx(async (itx) => {
      const waiting = await itx.signup_request.findFirst({
        where: { email, status: { in: ['needs_approval', 'approval_requested'] } },
        orderBy: { created_at: 'desc' },
        select: { id: true, display_name: true, organisation_name: true, send_count: true },
      });
      if (!waiting) return null;
      await itx.signup_request.update({
        where: { id: waiting.id },
        data: {
          token_hash: asBytes(hashToken(token)),
          expires_at: new Date(Date.now() + this.config.SIGNUP_LINK_HOURS * 3_600_000),
          last_sent_at: new Date(),
          send_count: waiting.send_count + 1,
        },
        select: { id: true },
      });
      return waiting;
    });
    if (!row) return false;
    await this.mailer.send(email, {
      title: `Your organisation "${row.organisation_name}" was approved`,
      body: `Hello ${row.display_name}, we approved a second Free organisation for you. Use the button to create "${row.organisation_name}". The link works for ${this.config.SIGNUP_LINK_HOURS} hours.`,
      url: this.link(token),
      ctaLabel: 'Create the organisation',
    });
    return true;
  }

  // ------------------------------------------------------------------------------- the creation

  private link(token: string): string {
    const base = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    return `${base}/signup/verify?token=${encodeURIComponent(token)}`;
  }

  private async mailVerification(
    email: string,
    name: string,
    organisation: string,
    token: string,
  ): Promise<void> {
    await this.mailer.send(email, {
      title: `Confirm your email to create "${organisation}"`,
      body: `Hello ${name}, you asked to create the organisation "${organisation}" in Asset Tracker. Confirm your email address and it is ready in seconds. The link works for ${this.config.SIGNUP_LINK_HOURS} hours. If you did not sign up, ignore this email.`,
      url: this.link(token),
      ctaLabel: 'Confirm and create the organisation',
    });
  }

  /** A slug nobody has: the name's, else the name's with a short random tail. */
  private async freeSlug(name: string): Promise<string> {
    const base = slugify(name).slice(0, 34).replace(/-+$/, '');
    for (let attempt = 0; attempt < 6; attempt++) {
      const slug =
        attempt === 0 && base.length >= 3
          ? base
          : `${base.length >= 3 ? base : 'org'}-${
              generateToken()
                .replace(/[^a-z0-9]/g, '')
                .slice(0, 5) || 'x'
            }`;
      if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) continue;
      const taken = await this.tenancy.withPreTenantTx((trx) =>
        trx.tenant_directory.findUnique({ where: { slug }, select: { tenant_id: true } }),
      );
      if (!taken) return slug;
    }
    return `org-${uuidv7().replace(/-/g, '').slice(-12)}`;
  }

  /**
   * Creates the organisation of a verified sign-up: claims the request (one organisation per link, even for a double
   * click), bootstraps the tenant, writes its plan row, accepts the owner's invitation with the password chosen and
   * signs them in.
   */
  private async createOrganisation(
    row: SignupRow,
    client: ClientInfo,
    plan: { plan: 'free'; approvalId: string | null } | { plan: CardPlanKey; reference: string },
  ) {
    const claimed = await this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<Array<{ password_hash: string | null }>>`
        update identity.signup_request set status = 'completed', completed_at = now()
         where id = ${row.id}::uuid and status in ('pending','needs_approval','approval_requested')
        returning password_hash`;
      return rows[0] ?? null;
    });
    if (!claimed?.password_hash) {
      throw new ApiProblem({
        code: 'token-invalid',
        detail: 'This organisation was already created. Sign in.',
      });
    }
    let tenantId: string | null = null;
    try {
      let result: Awaited<ReturnType<typeof bootstrapTenant>> | null = null;
      for (let attempt = 0; attempt < 3 && !result?.created; attempt++) {
        result = await bootstrapTenant(
          { tenancy: this.tenancy, identity: this.identity },
          {
            name: row.organisation_name,
            adminEmail: row.email,
            adminName: row.display_name,
            slug: await this.freeSlug(row.organisation_name),
          },
        );
      }
      if (!result?.created || !result.invitationToken) {
        throw new Error('could not create the organisation (no free slug)');
      }
      tenantId = result.tenantId;
      const createdId = result.tenantId;
      await this.identity.tx(async (itx) => {
        if (plan.plan === 'free') {
          await itx.tenant_plan.create({
            data: {
              tenant_id: createdId,
              plan_key: 'free',
              payment: 'none',
              signup_email: row.email,
              updated_by: 'signup',
            },
            select: { tenant_id: true },
          });
          if (plan.approvalId) {
            await itx.free_org_approval.updateMany({
              where: { id: plan.approvalId, used_at: null },
              data: { used_at: new Date(), used_tenant_id: createdId },
            });
          }
        } else {
          await writeCardPlan(itx, createdId, plan.plan, plan.reference, 'signup', row.email);
          await recordFunnel(itx, 'checkout_completed', { signupId: row.id, tenantId: createdId });
        }
        await itx.signup_request.update({
          where: { id: row.id },
          data: { tenant_id: createdId, plan_key: plan.plan },
          select: { id: true },
        });
        await recordFunnel(itx, 'organisation_created', { signupId: row.id, tenantId: createdId });
      });
      this.entitlements.invalidate(createdId);
      const signedIn = await this.auth.acceptSignupInvitation(
        {
          token: result.invitationToken,
          passwordHash: claimed.password_hash,
          displayName: row.display_name,
        },
        client,
      );
      await this.identity.tx((itx) =>
        itx.signup_request.update({
          where: { id: row.id },
          data: { password_hash: null, token_hash: null },
          select: { id: true },
        }),
      );
      return signedIn;
    } catch (err) {
      // Nothing was created (or the plan row could not be written): the link works again.
      if (!tenantId) {
        await this.identity
          .tx((itx) =>
            itx.signup_request.update({
              where: { id: row.id },
              data: { status: row.status, completed_at: null },
              select: { id: true },
            }),
          )
          .catch(() => undefined);
      }
      this.logger.error(`sign-up ${row.id} failed: ${String(err)}`);
      throw err;
    }
  }
}
