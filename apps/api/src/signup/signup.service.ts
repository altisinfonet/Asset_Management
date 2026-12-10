import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AuthContext,
  AuthService,
  type ClientInfo,
  type CreateOrganisationStepDto,
  OrganisationSwitchService,
  PasswordService,
  SecurityLogService,
  SignupResumeHook,
  type SignupResumer,
  type SignupResumeStep,
  ThrottleService,
} from '../auth/index.js';
import {
  type BillingInterval,
  CardBillingService,
  type CheckoutPayment,
  checkoutUnavailable,
  ControlPlaneMailer,
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type ProviderCheckout,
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
/** A request still waiting for its second step (or for a paid plan or an approval). */
const WAITING = ['pending', 'needs_approval', 'approval_requested'] as const;
/**
 * The token a sign-in hands out for the second step of a verified sign-up (ED-78, 2026-12-09): `rs.` and the secret
 * box's ciphertext of the request's id, the token's end and a fingerprint of the request's password hash. Every route
 * that takes the link's token takes it, for this long (never past the time to finish).
 */
const RESUME_PREFIX = 'rs.';
const RESUME_CONTEXT = 'signup:resume';
const RESUME_TOKEN_MS = 30 * 60_000;
const RESUME_FORMAT = 1;
const RESUME_BYTES = 1 + 16 + 4 + 16;
/** Wrong guesses of a request's password from its link per throttle window, then `429`. */
const PASSWORD_GUESSES = 5;

export interface SignupInput {
  display_name: string;
  email: string;
  password: string;
  form_token: string;
  website?: string;
}

interface SignupRow {
  id: string;
  email: string;
  display_name: string;
  organisation_name: string | null;
  password_hash: string | null;
  status: string;
  expires_at: Date;
  verified_at: Date | null;
  link_opened_at: Date | null;
  password_confirmed_at: Date | null;
  source: string;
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
  link_opened_at: true,
  password_confirmed_at: true,
  source: true,
} as const;

/** An open invitation of a proven email (the internal ids stay here; the person sees `id` and names). */
interface OpenInvitation {
  id: string;
  tenantId: string;
  slug: string;
  organisation_name: string;
  role_name: string;
  expires_at: Date;
}

export type { CreateOrganisationStepDto };

type PlanChoice =
  | { plan: 'free'; approvalId: string | null }
  | {
      plan: CardPlanKey;
      reference: string;
      provider?: 'fake' | 'razorpay';
      /** The verified Razorpay subscription (identity.billing_subscription) that pays for it (ED-79). */
      subscriptionRowId?: string;
    };

/** A paid creation that must first be paid at Razorpay (ED-79): the answer is `202` with the checkout. */
export interface PaymentRequired {
  paymentRequired: ProviderCheckout;
}

const accepted = (email: string) => ({ status: 'verification_sent' as const, email });
const lower = (email: string) => email.trim().toLowerCase();

/**
 * Self-service sign-up in two steps (M6-TOPS-01, the organisation limits of M6-TOPS-03; ED-78 and its amendment of
 * 2026-12-09), and "Create an organisation" for signed-in people.
 *
 *  - `POST /v1/signup` records a request (`identity.signup_request`: name, email, the password hashed, the link's
 *    SHA-256) and mails a link; nothing else exists until the email is verified. The answer never says whether the
 *    address has an account. Robots (a filled honeypot, a form sent back within seconds of being shown) get the same
 *    answer and nothing is sent; their attempts go to the security log.
 *  - The link (`POST /v1/signup/verify`) proves the mailbox and opens the second step: the person has
 *    `SIGNUP_FINISH_DAYS` to create an organisation (`/organisation`, `/checkout`) or to join one that invited the
 *    email (`/join`). Signing up again with the same email, or Send the link again, resumes a waiting request.
 *  - Creating goes through the tenant bootstrap (the one code path of the CLI and the operator console) on the Free
 *    plan, the person its active Administrator (their invitation accepted at once with the password chosen), and signs
 *    them in; the set-up guide opens. ONE Free organisation per person (decision 30): an email that already created a
 *    Free organisation needs a paid plan (`/checkout`, the fake provider in development) or an operator's approval.
 *  - A signed-in person (`/v1/auth/new-organisation`): the same step for the email of their sign-in; the new login
 *    gets the password of the current one (hash copied server side), then the browser session switches there (ED-59).
 *  - Limits per day, counted from the requests themselves: sign-ups and mails per address and per email;
 *    organisations created per email and per address (in-app ones too). Refusals are `429` and go to the security log.
 *  - Mails go straight to the mail transport, after the request committed: there is no organisation yet to queue them
 *    under (`mail.send` is per organisation). A failure is logged; the person can send the link again.
 *  - Signing in with the email and password of a waiting sign-up resumes it (`AuthService.login`, 2026-12-09): a
 *    verified one gets the second step and a short-lived token (`rs.`) that every route of the step takes in place of
 *    the link's token ({@link SignupService.stepForSignIn}).
 *
 * Every table here is a control-plane table of the sign-in role (`app_identity`); the tenant side is the bootstrap.
 */
@Injectable()
export class SignupService implements SignupResumer {
  private readonly logger = new Logger(SignupService.name);

  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly switcher: OrganisationSwitchService,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    private readonly mailer: ControlPlaneMailer,
    @Inject(ENTITLEMENT_SOURCE) private readonly entitlements: EntitlementSource,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly cards: CardBillingService,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    resumeHook: SignupResumeHook,
  ) {
    // the sign-in resumes a waiting sign-up through this service (the auth module cannot import this one)
    resumeHook.register(this);
  }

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

  /**
   * Organisations created a day per email and per address (decision 30, M6-TOPS-03): the completed requests that
   * created one (`plan_key` set; joining an invitation creates none), from the sign-up and from the app alike.
   */
  private async assertCreateLimits(email: string, client: ClientInfo): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    const ip = client.ip;
    const [counts] = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ by_email: number; by_ip: number }>>`
          select count(*) filter (where email = ${email})::int as by_email,
                 count(*) filter (where ${ip}::inet is not null and ip = ${ip}::inet)::int as by_ip
            from identity.signup_request
           where status = 'completed' and plan_key is not null and completed_at > ${since}
             and (email = ${email} or (${ip}::inet is not null and ip = ${ip}::inet))`,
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
        subject: email,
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
    const email = lower(input.email);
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
    const now = new Date();
    const linkEnds = new Date(Date.now() + this.config.SIGNUP_LINK_HOURS * 3_600_000);
    const name = await this.identity.tx(async (itx) => {
      // Signing up again while a request of the email waits (for its link, its second step, a paid plan or an
      // approval) only sends a new link, like Send again: it NEVER replaces the password or the name (2026-12-09).
      // Anybody can send this form with anybody's email; the password a request holds is used only once the holder
      // of the link confirmed it (`confirmPassword`, `newPassword`). The answer is the same either way.
      const waiting = await itx.signup_request.findFirst({
        where: { email, status: { in: [...WAITING] }, source: 'public', expires_at: { gt: now } },
        orderBy: { created_at: 'desc' },
        select: { id: true, send_count: true, expires_at: true, display_name: true },
      });
      const sent = {
        token_hash: asBytes(hashToken(token)),
        link_opened_at: null,
        last_sent_at: now,
      };
      let displayName = input.display_name.trim();
      if (waiting) {
        displayName = waiting.display_name;
        await itx.signup_request.update({
          where: { id: waiting.id },
          data: {
            ...sent,
            expires_at: waiting.expires_at > linkEnds ? waiting.expires_at : linkEnds,
            send_count: waiting.send_count + 1,
          },
          select: { id: true },
        });
      } else {
        const id = uuidv7();
        await itx.signup_request.create({
          data: {
            id,
            email,
            ...sent,
            display_name: displayName,
            password_hash: passwordHash,
            ip: client.ip,
            user_agent: client.userAgent?.slice(0, 500) ?? null,
            expires_at: linkEnds,
          },
          select: { id: true },
        });
        await recordFunnel(itx, 'signup_started', { signupId: id });
      }
      // Ended sign-ups do not stay (about 1 in 100 sign-ups clears the old ones).
      if (Math.random() < 0.01) await this.sweep(itx);
      return displayName;
    });
    await this.mailVerification(email, name, token);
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

  /**
   * Send the link again (also "Confirm your email" after signing in, 2026-12-09): a new link for the newest
   * request of the email that is still waiting (for its link, its second step, a paid plan or an approval). Always
   * the same answer.
   */
  async resend(emailInput: string, client: ClientInfo) {
    this.assertEnabled();
    const email = lower(emailInput);
    await this.assertSendLimits(email, client);
    const token = generateToken();
    const now = new Date();
    const linkEnds = new Date(Date.now() + this.config.SIGNUP_LINK_HOURS * 3_600_000);
    const row = await this.identity.tx(async (itx) => {
      const waiting = await itx.signup_request.findFirst({
        where: {
          email,
          status: { in: [...WAITING] },
          source: 'public',
          expires_at: { gt: now },
        },
        orderBy: { created_at: 'desc' },
        select: { id: true, send_count: true, display_name: true, expires_at: true },
      });
      if (!waiting) return null;
      await itx.signup_request.update({
        where: { id: waiting.id },
        data: {
          token_hash: asBytes(hashToken(token)),
          link_opened_at: null,
          expires_at: waiting.expires_at > linkEnds ? waiting.expires_at : linkEnds,
          last_sent_at: now,
          send_count: waiting.send_count + 1,
        },
        select: { id: true },
      });
      return waiting;
    });
    if (row) await this.mailVerification(email, row.display_name, token);
    return accepted(email);
  }

  // ---------------------------------------------------------------------------- the link's steps

  /**
   * The sign-up of a link (throttled per address like invitation links); 404 / 410 otherwise. The first opening of
   * a link verifies the email and gives the person `SIGNUP_FINISH_DAYS` to finish the second step.
   */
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
    let row: SignupRow | null;
    if (token.startsWith(RESUME_PREFIX)) {
      const resumed = await this.byResumeToken(token);
      if (resumed === 'timed_out') {
        throw new ApiProblem({
          code: 'token-expired',
          detail: 'Signing in to finish your sign-up timed out. Sign in again.',
        });
      }
      row = resumed;
    } else {
      row = await this.identity.tx((itx) =>
        itx.signup_request.findUnique({
          where: { token_hash: asBytes(hashToken(token)) },
          select: ROW_SELECT,
        }),
      );
    }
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
        detail: 'This link is not valid, or it was already used. Sign in, or sign up again.',
      });
    }
    if (row.expires_at.getTime() <= Date.now()) {
      throw new ApiProblem({
        code: 'token-expired',
        detail: 'This link has expired. Sign up again.',
      });
    }
    if (!row.link_opened_at) {
      const now = new Date();
      const finishBy = new Date(Date.now() + this.config.SIGNUP_FINISH_DAYS * DAY_MS);
      await this.identity.tx(async (itx) => {
        const marked = await itx.signup_request.updateMany({
          where: { id: row.id, link_opened_at: null },
          data: {
            link_opened_at: now,
            verified_at: row.verified_at ?? now,
            expires_at: finishBy > row.expires_at ? finishBy : row.expires_at,
          },
        });
        if (marked.count > 0 && !row.verified_at) {
          await recordFunnel(itx, 'email_verified', { signupId: row.id });
        }
      });
      return {
        ...row,
        link_opened_at: now,
        verified_at: row.verified_at ?? now,
        expires_at: finishBy > row.expires_at ? finishBy : row.expires_at,
      };
    }
    return row;
  }

  // ------------------------------------------------------------------ resumed by signing in

  /** The fingerprint of a request's password hash: signing up again (a new hash, a new salt) ends older tokens. */
  private static fingerprint(passwordHash: string): Buffer {
    return createHash('sha256').update(passwordHash).digest().subarray(0, 16);
  }

  /** The token of a sign-in that resumed the request (see `RESUME_PREFIX`). */
  private async resumeToken(id: string, passwordHash: string, until: Date): Promise<string> {
    const payload = Buffer.alloc(RESUME_BYTES);
    payload.writeUInt8(RESUME_FORMAT, 0);
    Buffer.from(id.replace(/-/g, ''), 'hex').copy(payload, 1);
    payload.writeUInt32BE(Math.floor(until.getTime() / 1000), 17);
    SignupService.fingerprint(passwordHash).copy(payload, 21);
    const box = await this.secrets.encrypt(new Uint8Array(payload), RESUME_CONTEXT);
    return `${RESUME_PREFIX}${Buffer.from(box).toString('base64url')}`;
  }

  /**
   * The request of a sign-in's token, or null: not ours or tampered with, or another password since (a new one set
   * from the link: another hash). `timed_out` after its 30 minutes. A
   * finished or expired request is returned as it is: {@link byToken} answers for it like for a used link.
   */
  private async byResumeToken(token: string): Promise<SignupRow | null | 'timed_out'> {
    let payload: Buffer;
    try {
      payload = Buffer.from(
        await this.secrets.decrypt(
          new Uint8Array(Buffer.from(token.slice(RESUME_PREFIX.length), 'base64url')),
          RESUME_CONTEXT,
        ),
      );
    } catch {
      return null;
    }
    if (payload.length !== RESUME_BYTES || payload.readUInt8(0) !== RESUME_FORMAT) return null;
    const hex = payload.subarray(1, 17).toString('hex');
    const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    if (payload.readUInt32BE(17) * 1000 <= Date.now()) return 'timed_out';
    const row = await this.identity.tx((itx) =>
      itx.signup_request.findUnique({ where: { id }, select: ROW_SELECT }),
    );
    if (!row || row.source !== 'public') return null;
    if (row.status === 'completed' || row.status === 'expired') return row;
    if (!row.password_hash || !row.password_confirmed_at) return null;
    const expected = SignupService.fingerprint(row.password_hash);
    return timingSafeEqual(expected, payload.subarray(21, RESUME_BYTES)) ? row : null;
  }

  /**
   * A sign-in matched this waiting, verified request ({@link SignupResumer}): its second step, and a token for it that
   * works for 30 minutes (never past the time to finish). Null when it ended meanwhile, or sign-up is off.
   */
  async stepForSignIn(signupId: string): Promise<SignupResumeStep | null> {
    if (!signupEnabled(this.config)) return null;
    const row = await this.identity.tx((itx) =>
      itx.signup_request.findUnique({ where: { id: signupId }, select: ROW_SELECT }),
    );
    if (
      !row?.password_hash ||
      !row.password_confirmed_at ||
      row.source !== 'public' ||
      !(WAITING as readonly string[]).includes(row.status) ||
      row.expires_at.getTime() <= Date.now()
    ) {
      return null;
    }
    const until = new Date(Math.min(Date.now() + RESUME_TOKEN_MS, row.expires_at.getTime()));
    return {
      token: await this.resumeToken(row.id, row.password_hash, until),
      token_expires_at: until.toISOString(),
      step: await this.stepOf(row),
    };
  }

  /** The verified link's second step: who, the organisation's name when one waits, the open invitations. */
  async verify(token: string, client: ClientInfo): Promise<CreateOrganisationStepDto> {
    this.assertEnabled();
    return this.stepOf(await this.byToken(token, client));
  }

  private async stepOf(row: SignupRow): Promise<CreateOrganisationStepDto> {
    return {
      email: row.email,
      display_name: row.display_name,
      organisation_name: row.organisation_name,
      approval_requested: row.status === 'approval_requested',
      checkout_available: this.provider.available,
      finish_by: row.expires_at.toISOString(),
      password_confirmed: row.password_confirmed_at !== null,
      invitations: (await this.openInvitations(row.email)).map(invitationDto),
    };
  }

  // --------------------------------------------------------------------- the request's password

  /**
   * The password a request holds becomes a login's only once the holder of the LINK (the mailbox) confirmed it:
   * anybody can sign up with anybody's email. `403 signup-password-required` until then (2026-12-09).
   */
  private assertPasswordConfirmed(row: SignupRow): void {
    if (!row.password_confirmed_at) {
      throw new ApiProblem({
        code: 'signup-password-required',
        detail:
          'Enter the password you chose when you signed up (or set a new one) before you continue.',
      });
    }
  }

  /** The two password routes take only the link of the mail: they are what proves the mailbox owner's password. */
  private assertLinkToken(token: string): void {
    if (token.startsWith(RESUME_PREFIX)) {
      throw problem.forbidden('Use the link in the email for this.');
    }
  }

  /**
   * The holder of the link confirms the password chosen at sign-up (`POST /v1/signup/password`): from then on the
   * request's password is theirs (creating, joining, signing in to finish). Five wrong guesses per request and
   * throttle window, then `429`; each one in the security log.
   */
  async confirmPassword(token: string, password: string, client: ClientInfo) {
    this.assertEnabled();
    this.assertLinkToken(token);
    const row = await this.byToken(token, client);
    const bucket = `signup-password:${row.id}`;
    const wait = await this.throttle.blockedFor(bucket, PASSWORD_GUESSES);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many wrong passwords. Set a new password, or try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    const right = row.password_hash
      ? await this.passwords.verify(row.password_hash, password)
      : await this.passwords.verifyDummy(password);
    if (!right) {
      await this.throttle.hit(bucket);
      await this.securityLog.record({
        eventType: 'login_failed',
        subject: row.email,
        client,
        detail: { kind: 'signup_password' },
      });
      throw problem.validation(
        [
          {
            pointer: '/password',
            message: 'That is not the password you chose. Try again, or set a new one.',
            code: 'incorrect',
          },
        ],
        'The password is not the one chosen at sign-up.',
      );
    }
    await this.throttle.reset(bucket);
    const now = new Date();
    await this.identity.tx((itx) =>
      itx.signup_request.updateMany({
        where: { id: row.id, password_hash: row.password_hash, password_confirmed_at: null },
        data: { password_confirmed_at: now },
      }),
    );
    return this.stepOf({ ...row, password_confirmed_at: row.password_confirmed_at ?? now });
  }

  /**
   * "Forgot the password you chose? Set a new one" (`POST /v1/signup/password/new`): the holder of the link (the
   * mailbox) sets the request's password under the sign-in's policy. The password held before (whoever sent the form)
   * stops working, and so do the tokens of a sign-in that resumed the request (another hash).
   */
  async newPassword(token: string, password: string, client: ClientInfo) {
    this.assertEnabled();
    this.assertLinkToken(token);
    const row = await this.byToken(token, client);
    const violation = await this.passwords.validate(password);
    if (violation) throw problem.validation([PasswordService.fieldError(violation)]);
    const hash = await this.passwords.hash(password);
    const now = new Date();
    const updated = await this.identity.tx((itx) =>
      itx.signup_request.updateMany({
        where: { id: row.id, status: { in: [...WAITING] } },
        data: { password_hash: hash, password_confirmed_at: now },
      }),
    );
    if (updated.count === 0) throw this.alreadyUsed();
    await this.throttle.reset(`signup-password:${row.id}`);
    return this.stepOf({ ...row, password_hash: hash, password_confirmed_at: now });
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

  private secondFree(email: string, organisationName: string, asked: boolean): ApiProblem {
    return new ApiProblem({
      code: 'second-free-organisation',
      detail: 'You already have a Free organisation. A second one needs a paid plan.',
      extensions: {
        email,
        organisation_name: organisationName,
        approval_requested: asked,
        checkout_available: this.provider.available,
      },
    });
  }

  private nameOf(given: string | undefined, row: { organisation_name: string | null }): string {
    const name = given?.trim() || row.organisation_name;
    if (!name) {
      throw problem.validation(
        [
          {
            pointer: '/organisation_name',
            message: 'Name the organisation.',
            code: 'required',
          },
        ],
        'The organisation needs a name.',
      );
    }
    return name;
  }

  /** The second step: the organisation on the Free plan (decision 30 and the daily limits apply). */
  async createOrganisation(token: string, organisationName: string, client: ClientInfo) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const name = this.nameOf(organisationName, row);
    const allowance = await this.freeAllowance(row.email);
    if (!allowance.allowed) {
      const asked = row.status === 'approval_requested';
      await this.identity.tx((itx) =>
        itx.signup_request.updateMany({
          where: { id: row.id, status: { in: [...WAITING] } },
          data: {
            status: asked ? 'approval_requested' : 'needs_approval',
            organisation_name: name,
          },
        }),
      );
      throw this.secondFree(row.email, name, asked);
    }
    await this.assertCreateLimits(row.email, client);
    return this.createFromRequest(row, name, client, {
      plan: 'free',
      approvalId: allowance.approvalId,
    });
  }

  /**
   * The organisation on a paid plan. The fake provider: created at once. Razorpay (ED-79): the first call (no
   * `payment`) creates a subscription for THIS sign-up and answers {@link PaymentRequired}; the page pays in Razorpay
   * Checkout and calls again with Razorpay's three values, which are verified (this sign-up's subscription, Razorpay's
   * signature, paid on the configured plan) before the organisation is created on the plan that was paid. A payment
   * whose organisation was never created (the browser closed) is used by the next call instead of charging again.
   */
  async checkout(
    token: string,
    plan: CardPlanKey,
    organisationName: string | undefined,
    client: ClientInfo,
    opts: { interval?: BillingInterval; payment?: CheckoutPayment } = {},
  ) {
    this.assertEnabled();
    if (!this.provider.available) throw checkoutUnavailable();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const name = this.nameOf(organisationName, row);
    await this.assertCreateLimits(row.email, client);
    if (this.cards.razorpay) {
      const owner = { kind: 'signup' as const, signupId: row.id };
      const paid = opts.payment
        ? (await this.cards.verifyCheckout(owner, opts.payment)).row
        : await this.cards.unclaimed(owner);
      if (!paid) {
        // the name waits with the request while the person pays (the paying call may leave it out)
        await this.identity.tx((itx) =>
          itx.signup_request.updateMany({
            where: { id: row.id, status: { in: [...WAITING] } },
            data: { organisation_name: name },
          }),
        );
        const started = await this.cards.start({
          plan,
          interval: opts.interval ?? 'monthly',
          signupId: row.id,
          email: row.email,
          name: row.display_name,
          createdBy: 'signup',
        });
        if (started.status === 'pending') return { paymentRequired: started.checkout };
        throw checkoutUnavailable();
      }
      return this.createFromRequest(row, name, client, {
        plan: paid.plan_key,
        reference: paid.subscription_id,
        provider: 'razorpay',
        subscriptionRowId: paid.id,
      });
    }
    const paid = await this.provider.checkout({
      plan,
      interval: opts.interval ?? 'monthly',
      email: row.email,
      createdBy: 'signup',
    });
    if (paid.status !== 'paid') throw checkoutUnavailable();
    return this.createFromRequest(row, name, client, { plan, reference: paid.reference });
  }

  /** The second step: join an organisation that invited the verified email; signed in there. */
  async join(token: string, invitationId: string, client: ClientInfo) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const invitation = (await this.openInvitations(row.email)).find((i) => i.id === invitationId);
    if (!invitation) throw problem.notFound('That invitation is not open any more.');
    const claimed = await this.claim(row.id, {
      organisationName: row.organisation_name,
      plan: null,
    });
    if (!claimed) throw this.alreadyUsed();
    try {
      const signedIn = await this.auth.acceptProvenInvitation(
        {
          tenantId: invitation.tenantId,
          invitationId: invitation.id,
          passwordHash: claimed,
          displayName: row.display_name,
        },
        client,
        true,
      );
      await this.forgetSecrets(row.id);
      return signedIn!;
    } catch (err) {
      await this.release(row);
      this.logger.error(`sign-up ${row.id} could not join: ${String(err)}`);
      throw err;
    }
  }

  /** After an operator approved a second Free organisation: a waiting request of the email is told. */
  async resumeAfterApproval(email: string): Promise<boolean> {
    const token = generateToken();
    const row = await this.identity.tx(async (itx) => {
      const waiting = await itx.signup_request.findFirst({
        where: { email, status: { in: ['needs_approval', 'approval_requested'] } },
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          display_name: true,
          organisation_name: true,
          send_count: true,
          source: true,
        },
      });
      if (!waiting) return null;
      await itx.signup_request.update({
        where: { id: waiting.id },
        data: {
          // Approved: a sign-up waits for its second step again (a fresh link, the name kept); a signed-in person's
          // request has no link and nothing more to wait for (they create the organisation from the app again).
          status: waiting.source === 'public' ? 'pending' : 'expired',
          token_hash: waiting.source === 'public' ? asBytes(hashToken(token)) : null,
          link_opened_at: null,
          expires_at: new Date(
            Date.now() +
              (waiting.source === 'public'
                ? this.config.SIGNUP_LINK_HOURS * 3_600_000
                : this.config.SIGNUP_FINISH_DAYS * DAY_MS),
          ),
          last_sent_at: new Date(),
          send_count: waiting.send_count + 1,
        },
        select: { id: true },
      });
      return waiting;
    });
    if (!row) return false;
    const organisation = row.organisation_name ?? 'your organisation';
    if (row.source === 'public') {
      await this.mailer.send(email, {
        title: `Your organisation "${organisation}" was approved`,
        body: `Hello ${row.display_name}, we approved a second Free organisation for you. Use the button to create "${organisation}". The link works for ${this.config.SIGNUP_LINK_HOURS} hours.`,
        url: this.link(token),
        ctaLabel: 'Create the organisation',
      });
    } else {
      await this.mailer.send(email, {
        title: `Your organisation "${organisation}" was approved`,
        body: `Hello ${row.display_name}, we approved a second Free organisation for you. Sign in and choose Create an organisation in your user menu to create "${organisation}".`,
        url: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/login`,
        ctaLabel: 'Sign in',
      });
    }
    return true;
  }

  // ------------------------------------------------------------------- signed in: the same step

  /** The step for a signed-in person: the email of their sign-in, invitations into OTHER organisations. */
  async inAppStep(auth: AuthContext, client: ClientInfo): Promise<CreateOrganisationStepDto> {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    const email = lower(auth.user.email);
    const waiting = await this.waitingApproval(email);
    return {
      email,
      display_name: auth.user.displayName,
      organisation_name: waiting?.organisation_name ?? null,
      approval_requested: waiting?.status === 'approval_requested',
      checkout_available: this.provider.available,
      finish_by: null,
      // the live sign-in's own password is used: nothing to confirm
      password_confirmed: true,
      invitations: (await this.openInvitations(email, auth.tenantId)).map(invitationDto),
    };
  }

  /**
   * A signed-in person creates an organisation (Free, or a paid plan through the checkout): decision 30 and the daily
   * limits apply as for a sign-up. The new login gets the password of the current one (the hash is copied server
   * side; nothing is typed again: the live sign-in proves the mailbox owner, as for Switch organisation, ED-59), then
   * the browser session switches there (a new session that keeps the current one's absolute end; the current one
   * ends; audited on both sides).
   */
  async createInApp(
    auth: AuthContext,
    input: {
      organisation_name: string;
      plan?: 'free' | CardPlanKey;
      interval?: BillingInterval;
      razorpay_payment_id?: string;
      razorpay_subscription_id?: string;
      razorpay_signature?: string;
    },
    client: ClientInfo,
  ) {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    const email = lower(auth.user.email);
    const name = input.organisation_name.trim();
    const wanted = input.plan ?? 'free';
    let allowance: { allowed: boolean; approvalId: string | null } | null = null;
    if (wanted === 'free') {
      allowance = await this.freeAllowance(email);
      if (!allowance.allowed) {
        const waiting = await this.waitingApproval(email);
        throw this.secondFree(email, name, waiting?.status === 'approval_requested');
      }
    } else if (!this.provider.available) {
      throw checkoutUnavailable();
    }
    await this.assertCreateLimits(email, client);
    const passwordHash = await this.currentPasswordHash(auth);
    let plan: PlanChoice;
    let id = uuidv7();
    if (wanted === 'free') {
      plan = { plan: 'free', approvalId: allowance?.approvalId ?? null };
    } else if (this.cards.razorpay) {
      // Razorpay (ED-79): pay first (202 with the checkout), then the same call with Razorpay's three values
      const owner = { kind: 'in_app' as const, email };
      const paid =
        input.razorpay_payment_id && input.razorpay_subscription_id && input.razorpay_signature
          ? (
              await this.cards.verifyCheckout(owner, {
                razorpay_payment_id: input.razorpay_payment_id,
                razorpay_subscription_id: input.razorpay_subscription_id,
                razorpay_signature: input.razorpay_signature,
              })
            ).row
          : await this.cards.unclaimed(owner);
      if (!paid) {
        const started = await this.cards.start({
          plan: wanted,
          interval: input.interval ?? 'monthly',
          signupId: id,
          email,
          name: auth.user.displayName,
          createdBy: `in_app:${email}`,
        });
        if (started.status === 'pending') return { paymentRequired: started.checkout };
        throw checkoutUnavailable();
      }
      if (paid.signup_id) id = paid.signup_id;
      plan = {
        plan: paid.plan_key,
        reference: paid.subscription_id,
        provider: 'razorpay',
        subscriptionRowId: paid.id,
      };
    } else {
      const started = await this.provider.checkout({
        plan: wanted,
        interval: input.interval ?? 'monthly',
        email,
        createdBy: `in_app:${email}`,
      });
      if (started.status !== 'paid') throw checkoutUnavailable();
      plan = { plan: wanted, reference: started.reference };
    }

    // The record of the creation: the daily limits and the funnel count it like a sign-up's.
    const now = new Date();
    await this.identity.tx((itx) =>
      itx.signup_request.create({
        data: {
          id,
          email,
          display_name: auth.user.displayName,
          organisation_name: name,
          status: 'completed',
          source: 'in_app',
          plan_key: plan.plan,
          ip: client.ip,
          user_agent: client.userAgent?.slice(0, 500) ?? null,
          send_count: 0,
          expires_at: now,
          verified_at: now,
          completed_at: now,
        },
        select: { id: true },
      }),
    );
    const holder: { tenantId: string | null } = { tenantId: null };
    let created: { tenantId: string; slug: string; invitationToken: string };
    try {
      created = await this.bootstrapFor(
        { email, displayName: auth.user.displayName, organisationName: name, signupId: id, plan },
        holder,
      );
      await this.auth.acceptProvenInvitation(
        {
          invitationToken: created.invitationToken,
          passwordHash,
          displayName: auth.user.displayName,
        },
        client,
        false,
      );
    } catch (err) {
      if (!holder.tenantId) {
        await this.identity
          .tx((itx) => itx.signup_request.deleteMany({ where: { id } }))
          .catch(() => undefined);
      }
      this.logger.error(`organisation of ${id} (in the app) failed: ${String(err)}`);
      throw err;
    }
    if (plan.plan === 'free' && plan.approvalId) await this.settleWaiting(email);
    return this.switcher.switchBrowser(auth, { tenant_slug: created.slug }, client);
  }

  /** A signed-in person joins an organisation that invited their email; the session switches there. */
  async joinInApp(auth: AuthContext, invitationId: string, client: ClientInfo) {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    const email = lower(auth.user.email);
    const invitation = (await this.openInvitations(email, auth.tenantId)).find(
      (i) => i.id === invitationId,
    );
    if (!invitation) throw problem.notFound('That invitation is not open any more.');
    await this.auth.acceptProvenInvitation(
      {
        tenantId: invitation.tenantId,
        invitationId: invitation.id,
        passwordHash: await this.currentPasswordHash(auth),
        displayName: auth.user.displayName,
      },
      client,
      false,
    );
    return this.switcher.switchBrowser(auth, { tenant_slug: invitation.slug }, client);
  }

  // ------------------------------------------------------------------------------- the creation

  private link(token: string): string {
    const base = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    return `${base}/signup/verify?token=${encodeURIComponent(token)}`;
  }

  private async mailVerification(email: string, name: string, token: string): Promise<void> {
    await this.mailer.send(email, {
      title: 'Confirm your email for Asset Tracker',
      body: `Hello ${name}, confirm your email address to finish signing up to Asset Tracker. Then create your organisation, or join one that invited you. The link works for ${this.config.SIGNUP_LINK_HOURS} hours. If you did not sign up, ignore this email.`,
      url: this.link(token),
      ctaLabel: 'Confirm your email',
    });
  }

  private alreadyUsed(): ApiProblem {
    return new ApiProblem({
      code: 'token-invalid',
      detail: 'This sign-up was already finished. Sign in.',
    });
  }

  /** The newest request of the email waiting for a paid plan or an approval. */
  private waitingApproval(email: string) {
    return this.identity.tx((itx) =>
      itx.signup_request.findFirst({
        where: {
          email,
          status: { in: ['needs_approval', 'approval_requested'] },
          expires_at: { gt: new Date() },
        },
        orderBy: { created_at: 'desc' },
        select: { organisation_name: true, status: true },
      }),
    );
  }

  /** A waiting request of the email ends once an approval was used by an organisation created in the app. */
  private async settleWaiting(email: string): Promise<void> {
    await this.identity.tx((itx) =>
      itx.signup_request.updateMany({
        where: { email, status: { in: ['needs_approval', 'approval_requested'] } },
        data: { status: 'expired', password_hash: null, token_hash: null },
      }),
    );
  }

  /** The password hash of the caller's current login (a session always has one: invitation or reset). */
  private async currentPasswordHash(auth: AuthContext): Promise<string> {
    const credential = await this.identity.tx((itx) =>
      itx.credential.findUnique({
        where: { tenant_id_user_id: { tenant_id: auth.tenantId, user_id: auth.userId } },
        select: { password_hash: true },
      }),
    );
    if (!credential) {
      throw problem.forbidden('Your sign-in has no password to carry over. Set a password first.');
    }
    return credential.password_hash;
  }

  /**
   * The open invitations of an email: a login of the email (`login_identity`) in an active organisation whose user
   * is still invited, with a pending invitation that has not expired and a live link. Read on the sign-in pool, then
   * in each organisation's own transaction (RLS); the caller's own organisation is left out.
   */
  private async openInvitations(email: string, exceptTenantId?: string): Promise<OpenInvitation[]> {
    const logins = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ tenant_id: string; user_id: string; slug: string }>>`
        select li.tenant_id::text as tenant_id, li.user_id::text as user_id, td.slug
          from identity.login_identity li
          join identity.tenant_directory td on td.tenant_id = li.tenant_id
         where li.email_lower = ${email} and li.status = 'active' and td.status = 'active'
           and not exists (select 1 from identity.credential c
                            where c.tenant_id = li.tenant_id and c.user_id = li.user_id)
         order by td.created_at`,
    );
    const found: OpenInvitation[] = [];
    for (const login of logins) {
      if (login.tenant_id === exceptTenantId) continue;
      const open = await this.tenancy.withTenantTx(
        { tenantId: login.tenant_id, locationScope: null },
        async (trx) => {
          const user = await trx.user_account.findUnique({
            where: { id: login.user_id },
            select: { status: true, archived_at: true },
          });
          if (!user || user.archived_at || user.status !== 'invited') return null;
          const invitation = await trx.invitation.findFirst({
            where: { user_id: login.user_id, status: 'pending', expires_at: { gt: new Date() } },
            orderBy: { created_at: 'desc' },
            select: { id: true, expires_at: true, role: { select: { name: true } } },
          });
          if (!invitation) return null;
          const tenant = await trx.tenant.findUnique({
            where: { id: login.tenant_id },
            select: { name: true },
          });
          return { invitation, name: tenant?.name ?? login.slug };
        },
      );
      if (!open) continue;
      const live = await this.identity.tx((itx) =>
        itx.invitation_token.count({
          where: {
            tenant_id: login.tenant_id,
            invitation_id: open.invitation.id,
            expires_at: { gt: new Date() },
          },
        }),
      );
      if (live === 0) continue;
      found.push({
        id: open.invitation.id,
        tenantId: login.tenant_id,
        slug: login.slug,
        organisation_name: open.name,
        role_name: open.invitation.role.name,
        expires_at: open.invitation.expires_at,
      });
    }
    return found.sort((a, b) => a.organisation_name.localeCompare(b.organisation_name));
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
   * Claims a waiting request (one organisation or one join per link, even for a double click): completed, with the
   * organisation's name and plan when it creates one. The password hash it holds, or null when it was taken.
   */
  private async claim(
    id: string,
    what: { organisationName: string | null; plan: string | null },
  ): Promise<string | null> {
    const rows = await this.identity.tx(
      (itx) => itx.$queryRaw<Array<{ password_hash: string | null }>>`
        update identity.signup_request
           set status = 'completed', completed_at = now(),
               organisation_name = ${what.organisationName}, plan_key = ${what.plan}
         where id = ${id}::uuid and status in ('pending','needs_approval','approval_requested')
        returning password_hash`,
    );
    return rows[0]?.password_hash ?? null;
  }

  /** Nothing was created: the link works again. */
  private async release(row: SignupRow): Promise<void> {
    await this.identity
      .tx((itx) =>
        itx.signup_request.update({
          where: { id: row.id },
          data: { status: row.status, completed_at: null, plan_key: null, tenant_id: null },
          select: { id: true },
        }),
      )
      .catch(() => undefined);
  }

  private async forgetSecrets(id: string): Promise<void> {
    await this.identity.tx((itx) =>
      itx.signup_request.update({
        where: { id },
        data: { password_hash: null, token_hash: null },
        select: { id: true },
      }),
    );
  }

  /**
   * The organisation itself: the tenant bootstrap (the one code path of the CLI and the console), its plan row (Free
   * with the email for decision 30, or the card plan of a checkout), the request pointed at it, the funnel. The new
   * tenant's id goes into `holder` as soon as it exists.
   */
  private async bootstrapFor(
    input: {
      email: string;
      displayName: string;
      organisationName: string;
      signupId: string;
      plan: PlanChoice;
    },
    holder: { tenantId: string | null },
  ): Promise<{ tenantId: string; slug: string; invitationToken: string }> {
    let result: Awaited<ReturnType<typeof bootstrapTenant>> | null = null;
    for (let attempt = 0; attempt < 3 && !result?.created; attempt++) {
      result = await bootstrapTenant(
        { tenancy: this.tenancy, identity: this.identity },
        {
          name: input.organisationName,
          adminEmail: input.email,
          adminName: input.displayName,
          slug: await this.freeSlug(input.organisationName),
        },
      );
    }
    if (!result?.created || !result.invitationToken) {
      throw new Error('could not create the organisation (no free slug)');
    }
    holder.tenantId = result.tenantId;
    const tenantId = result.tenantId;
    const plan = input.plan;
    await this.identity.tx(async (itx) => {
      if (plan.plan === 'free') {
        await itx.tenant_plan.create({
          data: {
            tenant_id: tenantId,
            plan_key: 'free',
            payment: 'none',
            signup_email: input.email,
            updated_by: 'signup',
          },
          select: { tenant_id: true },
        });
        if (plan.approvalId) {
          await itx.free_org_approval.updateMany({
            where: { id: plan.approvalId, used_at: null },
            data: { used_at: new Date(), used_tenant_id: tenantId },
          });
        }
      } else {
        await writeCardPlan(
          itx,
          tenantId,
          plan.plan,
          plan.reference,
          'signup',
          input.email,
          plan.provider ?? 'fake',
        );
        if (plan.subscriptionRowId) await this.cards.attach(itx, plan.subscriptionRowId, tenantId);
        await recordFunnel(itx, 'checkout_completed', { signupId: input.signupId, tenantId });
      }
      await itx.signup_request.update({
        where: { id: input.signupId },
        data: { tenant_id: tenantId, plan_key: plan.plan },
        select: { id: true },
      });
      await recordFunnel(itx, 'organisation_created', { signupId: input.signupId, tenantId });
    });
    this.entitlements.invalidate(tenantId);
    return { tenantId, slug: result.slug, invitationToken: result.invitationToken };
  }

  /** A verified request's organisation: created, the owner's invitation accepted with the password chosen, signed in. */
  private async createFromRequest(
    row: SignupRow,
    organisationName: string,
    client: ClientInfo,
    plan: PlanChoice,
  ) {
    const passwordHash = await this.claim(row.id, { organisationName, plan: plan.plan });
    if (!passwordHash) throw this.alreadyUsed();
    const holder: { tenantId: string | null } = { tenantId: null };
    try {
      const created = await this.bootstrapFor(
        {
          email: row.email,
          displayName: row.display_name,
          organisationName,
          signupId: row.id,
          plan,
        },
        holder,
      );
      const signedIn = await this.auth.acceptProvenInvitation(
        { invitationToken: created.invitationToken, passwordHash, displayName: row.display_name },
        client,
        true,
      );
      await this.forgetSecrets(row.id);
      return signedIn!;
    } catch (err) {
      // Nothing was created (or the plan row could not be written): the link works again.
      if (!holder.tenantId) await this.release(row);
      this.logger.error(`sign-up ${row.id} failed: ${String(err)}`);
      throw err;
    }
  }
}

function invitationDto(i: OpenInvitation) {
  return {
    id: i.id,
    organisation_name: i.organisation_name,
    role_name: i.role_name,
    expires_at: i.expires_at.toISOString(),
  };
}
