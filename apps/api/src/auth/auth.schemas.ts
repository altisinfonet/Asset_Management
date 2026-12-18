import { normaliseLanguage, normaliseLocale, normaliseTimeZone } from '@assettracker/schemas';
import { z } from 'zod';

/** Request bodies of the auth and access endpoints (openapi `components.schemas`). Strict: unknown fields are a 422. */

const email = z.string().trim().toLowerCase().pipe(z.email().max(320));
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/);
/** Policy codes (`too-short`...) come from PasswordService, so only an upper bound is enforced here. */
const passwordInput = z.string().max(4096);

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(1024),
  tenant_slug: slug.optional(),
});

export const mfaVerifySchema = z.strictObject({
  challenge_id: z.string().min(1).max(256),
  method: z.enum(['totp', 'webauthn', 'recovery_code']),
  code: z.string().min(1).max(4096),
});

export const forgotPasswordSchema = z.strictObject({ email });

export const resetPasswordSchema = z.strictObject({
  token: z.string().min(16).max(256),
  password: passwordInput,
});

export const acceptInvitationSchema = z.strictObject({
  token: z.string().min(16).max(256),
  password: passwordInput,
  display_name: z.string().trim().min(1).max(200),
  // 0.8.6 (lawyer brief F-6): "I agree to the Terms of Service and the Privacy policy" is required, as at sign-up (422
  // without it); the acceptance is kept on the login with the version of the texts (`LEGAL_TERMS_VERSION`)
  accept_terms: z.literal(true, {
    error: 'Agree to the Terms of Service and the Privacy policy to accept the invitation.',
  }),
});

export const invitationTokenParam = z.string().min(16).max(256);

export const totpCode = z.string().regex(/^[0-9 ]{6,8}$/, 'must be a 6-digit code');

export const mfaConfirmSchema = z.strictObject({ code: totpCode });

/**
 * `POST /v1/auth/mfa/enrol`: no body, or the current password. The password is REQUIRED on a limited session (the
 * organisation requires two-step verification and the login has none yet; independent security review 2026-12-16, L2).
 */
export const mfaEnrolStartSchema = z
  .strictObject({ password: z.string().min(1).max(1024).optional() })
  .optional();

export const reauthSchema = z
  .strictObject({
    password: z.string().max(1024).optional(),
    totp_code: totpCode.optional(),
  })
  .refine((v) => v.password !== undefined || v.totp_code !== undefined, {
    message: 'Send the current password or a current TOTP code.',
    path: ['password'],
  });

export const uuidParam = z.uuid();

// ---------------------------------------------------------- Sign in with Google / Microsoft (ED-98)

export const federatedProviderParam = z.enum(['google', 'microsoft']);

export const federatedStartSchema = z
  .strictObject({
    /** `sign_in` (the sign-in page) or `sign_up` (the sign-up page); the same callback either way. */
    intent: z.enum(['sign_in', 'sign_up']).default('sign_in'),
    tenant_slug: slug.optional(),
  })
  .optional();

const federatedCode = z.string().min(1).max(4096);
const federatedState = z.string().min(16).max(200);

export const federatedCallbackSchema = z.strictObject({
  provider: federatedProviderParam,
  code: federatedCode,
  state: federatedState,
});

export const federatedContinueSchema = z.strictObject({
  ticket: z.string().min(16).max(4000),
  tenant_slug: slug,
});

export const federatedLinkSchema = z.strictObject({ code: federatedCode, state: federatedState });

export const roleAssignmentSchema = z.strictObject({
  role_id: z.uuid(),
  scope_type: z.enum(['tenant', 'company', 'location']).default('tenant'),
  company_id: z.uuid().nullish(),
  location_id: z.uuid().nullish(),
});

const localeField = z.string().min(2).max(35).nullable();
/**
 * A person's own time zone (ED-84): an IANA name of the shared list, stored under its current name; `null` = the
 * organisation's. Anything else is a `422` (before 0.6.9 any text was taken and ignored).
 */
const timezoneField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (v) => normaliseTimeZone(v) !== null,
    'This is not a time zone we know: use an IANA name such as Asia/Kolkata or Europe/London.',
  )
  .transform((v) => normaliseTimeZone(v)!)
  .nullable();

/**
 * ED-87: a language of the list (`en`, `hi`, `es`, `fr`, `de`, `ar`; whether it is switched on is checked against the
 * database by the service) and a regional format of the list (`en-IN`, `de-DE`...), stored under its canonical case.
 */
export const languageField = z
  .string()
  .trim()
  .max(10)
  .refine(
    (v) => normaliseLanguage(v) !== null,
    'This is not a language of the app: use en, hi, es, fr, de or ar.',
  )
  .transform((v) => normaliseLanguage(v)!);
export const regionalFormatField = z
  .string()
  .trim()
  .max(35)
  .refine(
    (v) => normaliseLocale(v) !== null,
    'This is not a regional format we know: use one of the list, such as en-IN, en-GB or de-DE.',
  )
  .transform((v) => normaliseLocale(v)!);

/** `PATCH /v1/auth/me` (ED-84, ED-87): the signed-in person's own preferences. */
export const meUpdateSchema = z.strictObject({
  timezone: timezoneField.optional(),
  // ED-87: null = the organisation's
  language: languageField.nullable().optional(),
  locale: regionalFormatField.nullable().optional(),
});
export type MeUpdateBody = z.output<typeof meUpdateSchema>;

export const userCreateSchema = z.strictObject({
  email,
  display_name: z.string().trim().min(1).max(200),
  status: z.enum(['invited', 'active', 'disabled']).optional(),
  locale: localeField.optional(),
  timezone: timezoneField.optional(),
  role_assignments: z.array(roleAssignmentSchema).min(1).max(20),
  send_invite: z.boolean().default(true),
});

export const userUpdateSchema = z.strictObject({
  email: email.optional(),
  display_name: z.string().trim().min(1).max(200).optional(),
  status: z.enum(['invited', 'active', 'disabled']).optional(),
  locale: localeField.optional(),
  timezone: timezoneField.optional(),
  role_assignments: z.array(roleAssignmentSchema).min(1).max(20).optional(),
});

export const userListQuerySchema = z.object({
  status: z.enum(['invited', 'active', 'disabled']).optional(),
  role_id: z.uuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
  archived: z.enum(['exclude', 'include', 'only']).optional(),
});

export const apiKeyCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  scopes: z
    .array(z.string().regex(/^[a-z_]+:[a-z_*]+$/))
    .min(1)
    .max(100),
  expires_at: z.iso.datetime({ offset: true }).nullish(),
});

/**
 * M4-TOPS-02 (ED-59): switch to another organisation of the same email (`POST /v1/auth/switch` and
 * `/v1/auth/mobile/switch`). `method` and `code` answer an `mfa_required` step: the target login's
 * own second factor, sent together or not at all.
 */
export const switchOrganisationSchema = z
  .strictObject({
    tenant_slug: slug,
    method: z.enum(['totp', 'recovery_code']).optional(),
    code: z.string().min(1).max(256).optional(),
  })
  .refine((v) => (v.method === undefined) === (v.code === undefined), {
    message: 'Send method and code together.',
    path: ['code'],
  });

/**
 * M6-MOBL-02 (ED-80): "Delete my account". The password always; a current TOTP code when the login has MFA.
 * `all_organisations`: also ask (by a mailed confirmation link each) for the logins of the same email elsewhere.
 */
export const accountDeletionRequestSchema = z.strictObject({
  password: z.string().min(1).max(1024),
  totp_code: totpCode.optional(),
  all_organisations: z.boolean().default(false),
});

/** ED-80: the confirmation link of a login in another organisation, with that login's own second factor. */
export const accountDeletionConfirmSchema = z
  .strictObject({
    token: z.string().min(16).max(256),
    method: z.enum(['totp', 'recovery_code']).optional(),
    code: z.string().min(1).max(256).optional(),
  })
  .refine((v) => (v.method === undefined) === (v.code === undefined), {
    message: 'Send method and code together.',
    path: ['code'],
  });

/** ED-80: the cancel link of a person's own deletion. */
export const accountDeletionCancelSchema = z.strictObject({
  token: z.string().min(16).max(256),
});

export type AccountDeletionRequestBody = z.output<typeof accountDeletionRequestSchema>;
export type AccountDeletionConfirmBody = z.output<typeof accountDeletionConfirmSchema>;
export type AccountDeletionCancelBody = z.output<typeof accountDeletionCancelSchema>;
export type LoginBody = z.output<typeof loginSchema>;
export type SwitchOrganisationBody = z.output<typeof switchOrganisationSchema>;
export type MfaVerifyBody = z.output<typeof mfaVerifySchema>;
export type ReauthBody = z.output<typeof reauthSchema>;
export type FederatedStartBody = z.output<typeof federatedStartSchema>;
export type FederatedCallbackBody = z.output<typeof federatedCallbackSchema>;
export type FederatedContinueBody = z.output<typeof federatedContinueSchema>;
export type FederatedLinkBody = z.output<typeof federatedLinkSchema>;
export type MfaEnrolStartBody = z.output<typeof mfaEnrolStartSchema>;
export type RoleAssignmentBody = z.output<typeof roleAssignmentSchema>;
export type UserCreateBody = z.output<typeof userCreateSchema>;
export type UserUpdateBody = z.output<typeof userUpdateSchema>;
