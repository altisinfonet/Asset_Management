import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AuthContext,
  AuthService,
  type ClientInfo,
  type CreateOrganisationStepDto,
  FederatedService,
  type FederatedLink,
  OrganisationSwitchService,
  PasswordService,
  SecurityLogService,
  SignupResumeHook,
  type SignupResumer,
  type SignupResumeStep,
  type TermsRecord,
  bucketKey,
  ThrottleService,
} from '../auth/index.js';
import {
  BillingEngine,
  type BillingInterval,
  checkoutUnavailable,
  ControlPlaneMailer,
  type MandateMethod,
  type ProviderCheckout,
  type ProviderKind,
  recordFunnel,
  type SubscriptionRow,
  writeCardPlan,
} from '../billing/index.js';

/** The provider's checkout answer (Razorpay Checkout's `razorpay_*` values, or another provider's), with our id. */
export type CheckoutPayment = Record<string, string> & { checkout_id?: string };
import { bootstrapTenant, slugify } from '../bootstrap/bootstrap-tenant.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  type CardPlanKey,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
} from '../control-plane/index.js';
import { generateToken, hashToken, IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { mailText } from '../mail/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import { asBytes, TenancyService } from '../tenancy/index.js';

/** ED-87: the new organisation's language and regional format (the sign-up page's choice, else the browser's). */
type RegionalChoice = { language?: string; locale?: string };

const DAY_MS = 86_400_000;
/** A form older than this is refused with a field error (the person reloads the page). */
const FORM_MAX_AGE_MS = DAY_MS;
const FORM_CONTEXT = 'signup:form';
/** Lookups of sign-up links per address per throttle window (like invitation links). */
const TOKEN_ENDPOINT_MAX_PER_IP = 60;
/** A request still waiting for its second step or a paid plan (`approval_requested`: rows from before 0.6.2). */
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
  /** 0.8.5 (lawyer brief F-6): the person ticked "I agree to the Terms of Service and the Privacy policy". */
  accept_terms: true;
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
  terms_accepted_at: Date | null;
  terms_version: string | null;
  federated_provider: string | null;
  federated_subject: string | null;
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
  terms_accepted_at: true,
  terms_version: true,
  federated_provider: true,
  federated_subject: true,
} as const;

/** ED-98: the provider identity of a sign-up made with Google or Microsoft, for the login it creates or joins. */
const federatedOf = (
  row: Pick<SignupRow, 'federated_provider' | 'federated_subject' | 'email'>,
): FederatedLink | null =>
  (row.federated_provider === 'google' || row.federated_provider === 'microsoft') &&
  row.federated_subject
    ? { provider: row.federated_provider, subject: row.federated_subject, email: row.email }
    : null;

/** The acceptance a request holds (null for a request from before 0.8.5). */
const termsOf = (row: Pick<SignupRow, 'terms_accepted_at' | 'terms_version'>) =>
  row.terms_accepted_at && row.terms_version
    ? { acceptedAt: row.terms_accepted_at, version: row.terms_version }
    : null;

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
  | { plan: 'free' }
  | {
      plan: CardPlanKey;
      reference: string;
      provider?: ProviderKind;
      /** The paid subscription of the payments engine (identity.plan_subscription) that pays for it (ED-85). */
      subscriptionRowId?: string;
    };

/** A paid creation that must first be paid at Razorpay (ED-79): the answer is `202` with the checkout. */
export interface PaymentRequired {
  paymentRequired: ProviderCheckout;
}

const accepted = (email: string) => ({ status: 'verification_sent' as const, email });
const lower = (email: string) => email.trim().toLowerCase();

/**
 * The key of the one-Free-organisation rule (decision 30; independent security review 2026-12-16, INFO 4): the email
 * lower-cased, with plus-addressing removed from the local part (`a+1@x.example` is `a@x.example`): one mailbox,
 * one Free organisation. Only for this rule (and the lock around a creation); sign-in and everything else use the
 * email as typed. The SQL in {@link SignupService} applies the same rule to the stored `signup_email`.
 */
export function freeRuleEmail(email: string): string {
  const e = lower(email);
  const at = e.lastIndexOf('@');
  if (at <= 0) return e;
  const local = e.slice(0, at).split('+')[0];
  return local ? `${local}${e.slice(at)}` : e;
}

/** How long a creation for one email may hold its lease, and how long another one waits for it (M4). */
const CREATE_LEASE_TTL_MS = 120_000;
const CREATE_LEASE_WAIT_MS = 30_000;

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
 *    Free organisation needs a paid plan (`/checkout`, the fake provider in development). There is no approval of a
 *    second Free organisation (founder 2026-12-11, ED-78 amendment): for an exception an operator creates the
 *    organisation in the operator console (Create organisation) and invites the person as its owner.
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
    private readonly engine: BillingEngine,
    private readonly federated: FederatedService,
    private readonly settings: ServiceSettings,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    resumeHook: SignupResumeHook,
  ) {
    // the sign-in resumes a waiting sign-up through this service (the auth module cannot import this one)
    resumeHook.register(this);
  }

  private assertEnabled(): void {
    if (!this.settings.signupEnabled) {
      throw new ApiProblem({
        code: 'signup-disabled',
        detail: 'Sign-up is closed on this server. Ask us to create your organisation.',
      });
    }
  }

  // ----------------------------------------------------------------------------------- the form

  async status() {
    if (!this.settings.signupEnabled) return { enabled: false, form_token: null };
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
      // Signing up again while a request of the email waits (for its link, its second step or a paid plan) only
      // sends a new link, like Send again: it NEVER replaces the password or the name (2026-12-09).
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
      // 0.8.5 (lawyer brief F-6): the acceptance of the texts in force (`LEGAL_TERMS_VERSION`), with its time
      const terms = { terms_accepted_at: now, terms_version: this.config.LEGAL_TERMS_VERSION };
      if (waiting) {
        displayName = waiting.display_name;
        await itx.signup_request.update({
          where: { id: waiting.id },
          data: {
            ...sent,
            ...terms,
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
            ...terms,
          },
          select: { id: true },
        });
        await recordFunnel(itx, 'signup_started', { signupId: id });
      }
      // Ended sign-ups are deleted by the retention role's daily sweep (0.8.5, ED-93: `RETENTION_SIGNUP_DAYS`; the api's
      // sweep of about 1 in 100 sign-ups is gone, lawyer brief F-2).
      return displayName;
    });
    await this.mailVerification(email, name, token, client.acceptLanguage);
    return accepted(email);
  }

  /**
   * Send the link again (also "Confirm your email" after signing in, 2026-12-09): a new link for the newest
   * request of the email that is still waiting (for its link, its second step or a paid plan). Always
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
    if (row) await this.mailVerification(email, row.display_name, token, client.acceptLanguage);
    return accepted(email);
  }

  /**
   * ED-98: "Sign up with Google / Microsoft". The provider verified the email (the ticket of the callback holds it), so
   * no link is mailed: the request is recorded as verified, with the password chosen here (confirmed: the person typed
   * it now and proved the mailbox through the provider), the Terms accepted and the provider identity; the answer is
   * the second step with a 30-minute token, exactly like a sign-in that resumed a verified sign-up. The login the step
   * creates or joins is linked to the provider identity. Every login keeps a password (ED-98): it is what proves the
   * person again for sensitive actions and what still works if the provider account is lost.
   */
  async signUpFederated(
    input: { ticket: string; display_name: string; password: string; accept_terms: true },
    client: ClientInfo,
  ) {
    this.assertEnabled();
    const identity = await this.federated.signupIdentity(input.ticket);
    const email = lower(identity.email);
    const violation = await this.passwords.validate(input.password);
    if (violation) throw problem.validation([PasswordService.fieldError(violation)]);
    await this.assertSendLimits(email, client);
    const passwordHash = await this.passwords.hash(input.password);
    const now = new Date();
    const id = uuidv7();
    await this.identity.tx(async (itx) => {
      await itx.signup_request.create({
        data: {
          id,
          email,
          display_name: input.display_name.trim(),
          password_hash: passwordHash,
          ip: client.ip,
          user_agent: client.userAgent?.slice(0, 500) ?? null,
          send_count: 1,
          last_sent_at: now,
          expires_at: new Date(Date.now() + this.config.SIGNUP_FINISH_DAYS * DAY_MS),
          verified_at: now,
          link_opened_at: now,
          password_confirmed_at: now,
          terms_accepted_at: now,
          terms_version: this.config.LEGAL_TERMS_VERSION,
          federated_provider: identity.provider,
          federated_subject: identity.subject,
        },
        select: { id: true },
      });
      await recordFunnel(itx, 'signup_started', { signupId: id });
      await recordFunnel(itx, 'email_verified', { signupId: id });
    });
    const resumed = await this.stepForSignIn(id);
    if (!resumed) throw this.alreadyUsed();
    return {
      status: 'signup_organisation_required' as const,
      signup: { email, email_verified: true as const, ...resumed },
    };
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
    if (!this.settings.signupEnabled) return null;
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
      // deprecated (0.6.7): there is no approval of a second Free organisation any more; always false
      approval_requested: false,
      checkout_available: await this.engine.available(),
      ...(await this.engine.newCheckoutOptions()),
      finish_by: row.expires_at.toISOString(),
      password_confirmed: row.password_confirmed_at !== null,
      // the sign-up's own acceptance (0.8.5) goes to the login it creates or joins; 0.8.7 (AUDIT B.131): asked again
      // when the request holds none of the texts in force (a request from before 0.8.5, or the texts changed since)
      terms_acceptance_required: this.requestTermsInForce(row) === null,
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

  /** The request's acceptance when it is of the Terms of Service and the Privacy policy in force, else null. */
  private requestTermsInForce(row: SignupRow): TermsRecord | null {
    const terms = termsOf(row);
    return terms?.version === this.config.LEGAL_TERMS_VERSION ? terms : null;
  }

  /**
   * 0.8.7 (AUDIT B.131, lawyer brief F-6): the acceptance a sign-up's second step gives the login it creates or joins,
   * by the rule of a signed-in person's new login (B.129). The request's own acceptance when it is of the texts in
   * force (no source: the sign-up's, as since 0.8.5); otherwise `accept_terms: true` is required, recorded now on the
   * request (so a paid plan's return from the provider carries it) and on the login (`accepted`). Neither: `422` at
   * `/accept_terms`, checked before anything is created, paid for or used up. The `row` given is updated in place.
   */
  private async termsForRequest(row: SignupRow, acceptTerms?: boolean): Promise<TermsRecord> {
    if (acceptTerms === true) {
      const acceptedAt = new Date();
      const version = this.config.LEGAL_TERMS_VERSION;
      await this.identity.tx((itx) =>
        itx.signup_request.updateMany({
          where: { id: row.id, status: { in: [...WAITING] } },
          data: { terms_accepted_at: acceptedAt, terms_version: version },
        }),
      );
      row.terms_accepted_at = acceptedAt;
      row.terms_version = version;
      return { acceptedAt, version, source: 'accepted' };
    }
    const held = this.requestTermsInForce(row);
    if (held) return held;
    throw problem.validation([
      {
        pointer: '/accept_terms',
        message:
          'The Terms of Service or the Privacy policy changed since you signed up (or your sign-up has no acceptance): agree to them to continue.',
      },
    ]);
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
    // Reserved before the password is checked (review 2026-12-16, M1): parallel guesses are counted one by one.
    const reserved = await this.throttle.attempt([{ bucket, max: PASSWORD_GUESSES }]);
    if (!reserved.ok) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many wrong passwords. Set a new password, or try again later.',
        headers: { 'Retry-After': String(reserved.wait) },
      });
    }
    const right = row.password_hash
      ? await this.passwords.verify(row.password_hash, password)
      : await this.passwords.verifyDummy(password);
    if (!right) {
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

  /**
   * Whether the email may create a Free organisation: one per verified email (decision 30), never more. Plus-addressing
   * does not make another email for this rule ({@link freeRuleEmail}).
   */
  private async freeAllowed(email: string): Promise<boolean> {
    const key = freeRuleEmail(email);
    const [row] = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ n: number }>>`
          select count(*)::int as n from identity.tenant_plan
           where plan_key = 'free' and signup_email is not null
             and (signup_email = ${lower(email)}
                  or regexp_replace(signup_email, '\\+[^@]*@', '@') = ${key})`,
    );
    return (row?.n ?? 0) === 0;
  }

  /**
   * Independent security review 2026-12-16 (M4): the check of the one-Free rule and of the daily limit per email, and
   * the creation that follows them, run for one email (one {@link freeRuleEmail}) at a time: parallel "Create
   * organisation" calls wait for each other (at most {@link CREATE_LEASE_WAIT_MS}, then `429`), so the second one sees
   * the first one's organisation. Before, they all passed the checks before any organisation existed.
   */
  private async oneAtATime<T>(email: string, fn: () => Promise<T>): Promise<T> {
    const bucket = `signup-create:${bucketKey(freeRuleEmail(email))}`;
    const deadline = Date.now() + CREATE_LEASE_WAIT_MS;
    while (!(await this.throttle.lease(bucket, CREATE_LEASE_TTL_MS))) {
      if (Date.now() > deadline) {
        throw this.tooMany(
          'An organisation is being created for this email right now. Try again in a minute.',
          60,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100 + Math.floor(Math.random() * 150)));
    }
    try {
      return await fn();
    } finally {
      await this.throttle.reset(bucket).catch(() => undefined);
    }
  }

  private secondFree(email: string, organisationName: string): ApiProblem {
    return new ApiProblem({
      code: 'second-free-organisation',
      detail: 'You already have a Free organisation. A second one needs a paid plan.',
      extensions: {
        email,
        organisation_name: organisationName,
        // deprecated (0.6.7): always false; removed after the 6-month deprecation period
        approval_requested: false,
        checkout_available: this.engine.registry.mode !== 'none',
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
  async createOrganisation(
    token: string,
    organisationName: string,
    client: ClientInfo,
    timeZone?: string,
    country?: string,
    regional?: RegionalChoice,
    acceptTerms?: boolean,
  ) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const name = this.nameOf(organisationName, row);
    const terms = await this.termsForRequest(row, acceptTerms);
    return this.oneAtATime(row.email, async () => {
      if (!(await this.freeAllowed(row.email))) {
        // the name waits with the request for a paid plan (`/checkout`)
        await this.identity.tx((itx) =>
          itx.signup_request.updateMany({
            where: { id: row.id, status: { in: [...WAITING] } },
            data: { status: 'needs_approval', organisation_name: name },
          }),
        );
        throw this.secondFree(row.email, name);
      }
      await this.assertCreateLimits(row.email, client);
      return this.createFromRequest(
        row,
        name,
        client,
        { plan: 'free' },
        terms,
        timeZone,
        country,
        regional,
      );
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
    opts: {
      interval?: BillingInterval;
      payment?: CheckoutPayment;
      timeZone?: string;
      /** [ORG-INTL] ED-86: the creating browser's country hint. */
      country?: string;
      regional?: RegionalChoice;
      phone?: string;
      method?: MandateMethod;
      providerId?: string;
      /** 0.8.7 (AUDIT B.131): ticked when the step asked (`terms_acceptance_required`). */
      acceptTerms?: true;
    } = {},
  ) {
    this.assertEnabled();
    if (!(await this.engine.available())) throw checkoutUnavailable();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const name = this.nameOf(organisationName, row);
    const terms = await this.termsForRequest(row, opts.acceptTerms);
    return this.oneAtATime(row.email, async () => {
      await this.assertCreateLimits(row.email, client);
      const owner = { kind: 'signup' as const, signupId: row.id };
      let paid: SubscriptionRow | null = opts.payment
        ? await this.engine.confirm(owner, opts.payment)
        : await this.engine.unclaimed(owner);
      if (!paid) {
        // the name waits with the request while the person pays (the paying call may leave it out)
        await this.identity.tx((itx) =>
          itx.signup_request.updateMany({
            where: { id: row.id, status: { in: [...WAITING] } },
            data: { organisation_name: name },
          }),
        );
        const started = await this.engine.startCheckout({
          owner,
          plan,
          interval: opts.interval ?? 'monthly',
          payer: { name: row.display_name, email: row.email, contact: opts.phone ?? null },
          customerName: name,
          createdBy: 'signup',
          method: opts.method ?? null,
          providerId: opts.providerId ?? null,
          clientIp: client.ip,
        });
        if (started.status === 'pending') return { paymentRequired: started.checkout };
        paid = started.subscription;
      }
      // AUDIT B.102: the paid subscription is claimed before anything is created (refused when the sweep abandoned and
      // refunded it, even through a link extended past the sweep); released when nothing was created
      paid = await this.engine.claimForCreation(paid.id);
      const claimedId = paid.id;
      return this.createFromRequest(
        row,
        name,
        client,
        {
          plan: paid.plan_key,
          reference: paid.reference,
          provider: paid.provider_kind,
          subscriptionRowId: paid.id,
        },
        terms,
        opts.timeZone,
        opts.country,
        opts.regional,
      ).catch(async (err: unknown) => {
        await this.engine.releaseClaim(claimedId).catch(() => undefined);
        throw err;
      });
    });
  }
  /** The second step: join an organisation that invited the verified email; signed in there. */
  async join(token: string, invitationId: string, client: ClientInfo, acceptTerms?: boolean) {
    this.assertEnabled();
    const row = await this.byToken(token, client);
    this.assertPasswordConfirmed(row);
    const terms = await this.termsForRequest(row, acceptTerms);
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
        terms,
        federatedOf(row),
      );
      await this.forgetSecrets(row.id);
      return signedIn!;
    } catch (err) {
      await this.release(row);
      this.logger.error(`sign-up ${row.id} could not join: ${String(err)}`);
      throw err;
    }
  }

  // ------------------------------------------------------------------- signed in: the same step

  /** The step for a signed-in person: the email of their sign-in, invitations into OTHER organisations. */
  async inAppStep(auth: AuthContext, client: ClientInfo): Promise<CreateOrganisationStepDto> {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    const email = lower(auth.user.email);
    const waiting = await this.waitingForPaidPlan(email);
    return {
      email,
      display_name: auth.user.displayName,
      organisation_name: waiting?.organisation_name ?? null,
      // deprecated (0.6.7): there is no approval of a second Free organisation any more; always false
      approval_requested: false,
      checkout_available: await this.engine.available(),
      ...(await this.engine.newCheckoutOptions()),
      finish_by: null,
      // the live sign-in's own password is used: nothing to confirm
      password_confirmed: true,
      // 0.8.6 (AUDIT B.129): ask again when no login of the person accepted the Terms in force
      terms_acceptance_required: (await this.carriedTerms(auth)) === null,
      invitations: (await this.openInvitations(email, auth.tenantId)).map(invitationDto),
    };
  }

  /**
   * 0.8.6 (AUDIT B.129, lawyer brief F-6, founder decision 2026-12-18): the newest acceptance of the Terms of Service
   * and the Privacy policy IN FORCE (`LEGAL_TERMS_VERSION`) among the signed-in person's logins, or null (none, or
   * only of an older version: the person is asked again).
   */
  private async carriedTerms(auth: AuthContext): Promise<TermsRecord | null> {
    const current = this.config.LEGAL_TERMS_VERSION;
    const latest = (await this.switcher.termsAcceptances(auth))
      .filter((a) => a.version === current)
      .sort((a, b) => b.acceptedAt.getTime() - a.acceptedAt.getTime())[0];
    return latest
      ? { acceptedAt: latest.acceptedAt, version: latest.version, source: 'carried' }
      : null;
  }

  /**
   * The acceptance a signed-in person's NEW login gets (creating or joining another organisation in the app; 0.8.6,
   * AUDIT B.129): ticked now (`accept_terms: true`, the time is now) or, without the box, an earlier acceptance of
   * the version in force copied with its own time. Neither: `422` at `/accept_terms`, before anything is created,
   * paid for or used up. A fresh tick wins over a copy: it is the newer evidence.
   */
  private async termsForNewLogin(auth: AuthContext, acceptTerms?: boolean): Promise<TermsRecord> {
    if (acceptTerms === true) {
      return {
        acceptedAt: new Date(),
        version: this.config.LEGAL_TERMS_VERSION,
        source: 'accepted',
      };
    }
    const carried = await this.carriedTerms(auth);
    if (carried) return carried;
    throw problem.validation([
      {
        pointer: '/accept_terms',
        message:
          'The Terms of Service or the Privacy policy changed since you last agreed (or you never did): agree to them to create or join another organisation.',
      },
    ]);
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
      time_zone?: string | undefined;
      /** [ORG-INTL] ED-86: the creating browser's country hint. */
      country?: string | undefined;
      // ED-87: resolved by the controller (the body, else Accept-Language)
      language?: string | undefined;
      locale?: string | undefined;
      razorpay_payment_id?: string;
      razorpay_order_id?: string;
      razorpay_subscription_id?: string;
      razorpay_signature?: string;
      checkout_id?: string;
      provider_response?: Record<string, string>;
      phone?: string;
      method?: MandateMethod;
      provider_id?: string;
      /** 0.8.6 (AUDIT B.129): "I agree to the Terms of Service and the Privacy policy", when asked. */
      accept_terms?: true;
    },
    client: ClientInfo,
  ) {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    // before anything is created or paid for: the Terms the new login is recorded with, or 422
    const terms = await this.termsForNewLogin(auth, input.accept_terms);
    return this.oneAtATime(lower(auth.user.email), () =>
      this.createInAppNow(auth, input, client, terms),
    );
  }

  /** {@link createInApp}, for one email at a time. */
  private async createInAppNow(
    auth: AuthContext,
    input: Parameters<SignupService['createInApp']>[1],
    client: ClientInfo,
    terms: TermsRecord,
  ) {
    const email = lower(auth.user.email);
    const name = input.organisation_name.trim();
    const wanted = input.plan ?? 'free';
    if (wanted === 'free') {
      if (!(await this.freeAllowed(email))) throw this.secondFree(email, name);
    } else if (!(await this.engine.available())) {
      throw checkoutUnavailable();
    }
    await this.assertCreateLimits(email, client);
    const passwordHash = await this.currentPasswordHash(auth);
    let plan: PlanChoice;
    let claimedId: string | null = null;
    let id = uuidv7();
    if (wanted === 'free') {
      plan = { plan: 'free' };
    } else {
      // pay first (ED-79, ED-85): 202 with the checkout, then the same call with the provider's answer
      const owner = { kind: 'in_app' as const, email, signupId: id };
      const answer: CheckoutPayment | null =
        input.razorpay_payment_id && input.razorpay_signature
          ? {
              razorpay_payment_id: input.razorpay_payment_id,
              razorpay_signature: input.razorpay_signature,
              ...(input.razorpay_order_id ? { razorpay_order_id: input.razorpay_order_id } : {}),
              ...(input.checkout_id ? { checkout_id: input.checkout_id } : {}),
            }
          : input.checkout_id && input.provider_response
            ? { ...input.provider_response, checkout_id: input.checkout_id }
            : null;
      let paid: SubscriptionRow | null = answer
        ? await this.engine.confirm(owner, answer)
        : await this.engine.unclaimed(owner);
      if (!paid) {
        const started = await this.engine.startCheckout({
          owner,
          plan: wanted,
          interval: input.interval ?? 'monthly',
          payer: { name: auth.user.displayName, email, contact: input.phone ?? null },
          customerName: name,
          createdBy: `in_app:${email}`,
          method: input.method ?? null,
          providerId: input.provider_id ?? null,
          clientIp: client.ip,
        });
        if (started.status === 'pending') return { paymentRequired: started.checkout };
        paid = started.subscription;
      }
      // AUDIT B.102: claimed before anything is created (refused when the sweep abandoned and refunded it)
      paid = await this.engine.claimForCreation(paid.id);
      claimedId = paid.id;
      if (paid.signup_id) id = paid.signup_id;
      plan = {
        plan: paid.plan_key,
        reference: paid.reference,
        provider: paid.provider_kind,
        subscriptionRowId: paid.id,
      };
    }
    const release = async () => {
      if (claimedId) await this.engine.releaseClaim(claimedId).catch(() => undefined);
    };
    // The record of the creation: the daily limits and the funnel count it like a sign-up's.
    const now = new Date();
    await this.identity
      .tx((itx) =>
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
      )
      .catch(async (err: unknown) => {
        await release();
        throw err;
      });
    const holder: { tenantId: string | null } = { tenantId: null };
    let created: { tenantId: string; slug: string; invitationToken: string };
    try {
      created = await this.bootstrapFor(
        {
          email,
          displayName: auth.user.displayName,
          organisationName: name,
          signupId: id,
          plan,
          timeZone: input.time_zone,
          country: input.country,
          language: input.language,
          locale: input.locale,
        },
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
        terms,
      );
    } catch (err) {
      if (!holder.tenantId) {
        await this.identity
          .tx((itx) => itx.signup_request.deleteMany({ where: { id } }))
          .catch(() => undefined);
      }
      await release();
      this.logger.error(`organisation of ${id} (in the app) failed: ${String(err)}`);
      throw err;
    }
    return this.switcher.switchBrowser(auth, { tenant_slug: created.slug }, client);
  }

  /** A signed-in person joins an organisation that invited their email; the session switches there. */
  async joinInApp(
    auth: AuthContext,
    invitationId: string,
    client: ClientInfo,
    /** 0.8.6 (AUDIT B.129): "I agree to the Terms of Service and the Privacy policy", when asked. */
    acceptTerms?: true,
  ) {
    this.assertEnabled();
    this.switcher.assertBrowserSwitchPossible(auth, client);
    const email = lower(auth.user.email);
    const invitation = (await this.openInvitations(email, auth.tenantId)).find(
      (i) => i.id === invitationId,
    );
    if (!invitation) throw problem.notFound('That invitation is not open any more.');
    // before the invitation is used up: the Terms the new login is recorded with, or 422
    const terms = await this.termsForNewLogin(auth, acceptTerms);
    await this.auth.acceptProvenInvitation(
      {
        tenantId: invitation.tenantId,
        invitationId: invitation.id,
        passwordHash: await this.currentPasswordHash(auth),
        displayName: auth.user.displayName,
      },
      client,
      false,
      terms,
    );
    return this.switcher.switchBrowser(auth, { tenant_slug: invitation.slug }, client);
  }

  // ------------------------------------------------------------------------------- the creation

  private link(token: string): string {
    const base = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    return `${base}/signup/verify?token=${encodeURIComponent(token)}`;
  }

  /** ED-87: in the language of the browser that signed up (no organisation exists yet). */
  private async mailVerification(
    email: string,
    name: string,
    token: string,
    acceptLanguage?: string | null,
  ): Promise<void> {
    const { language } = this.mailer.regionalOfBrowser(acceptLanguage);
    const t = mailText(language);
    await this.mailer.send(email, {
      title: t('signup.verify.title'),
      body: t('signup.verify.body', { name, hours: this.config.SIGNUP_LINK_HOURS }),
      url: this.link(token),
      ctaLabel: t('signup.verify.cta'),
      language,
    });
  }

  private alreadyUsed(): ApiProblem {
    return new ApiProblem({
      code: 'token-invalid',
      detail: 'This sign-up was already finished. Sign in.',
    });
  }

  /** The newest request of the email waiting for a paid plan (a refused second Free organisation). */
  private waitingForPaidPlan(email: string) {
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
        data: {
          password_hash: null,
          token_hash: null,
          federated_provider: null,
          federated_subject: null,
        },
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
      /** ED-84: the creating browser's zone (Asia/Kolkata when missing or unknown). */
      timeZone?: string | undefined;
      /** [ORG-INTL] ED-86: the creating browser's country (IN when missing or unknown). */
      country?: string | undefined;
      /** ED-87: the language and regional format chosen or sent by the browser (English and en-IN otherwise). */
      language?: string | undefined;
      locale?: string | undefined;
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
          timeZone: input.timeZone ?? null,
          country: input.country ?? null,
          language: input.language ?? null,
          locale: input.locale ?? null,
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
        if (plan.subscriptionRowId) await this.engine.attach(itx, plan.subscriptionRowId, tenantId);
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
    terms: TermsRecord,
    timeZone?: string,
    country?: string,
    regional?: RegionalChoice,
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
          timeZone,
          country,
          ...regional,
        },
        holder,
      );
      const signedIn = await this.auth.acceptProvenInvitation(
        { invitationToken: created.invitationToken, passwordHash, displayName: row.display_name },
        client,
        true,
        terms,
        federatedOf(row),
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
