import { z } from 'zod';
import { federatedContinueSchema, loginSchema } from './auth.schemas.js';

/**
 * Request bodies of the mobile sign-in (M3-AUTH-01, ED-44; openapi `MobileAuthorizeRequest`,
 * `MobileAuthorizeMfaRequest`, `MobileTokenRequest`, `MobileRevokeRequest`). Strict: unknown fields are a 422.
 * Only the S256 PKCE method exists: `plain` (a downgrade) or a missing challenge is a 422.
 */

const clientId = z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/);
const redirectUri = z.string().min(1).max(300);
/** BASE64URL(SHA-256(verifier)) without padding is always 43 characters. */
const codeChallenge = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'must be a base64url SHA-256 (43 chars)');
/** RFC 7636 section 4.1: 43-128 characters of [A-Z a-z 0-9 - . _ ~]. */
const codeVerifier = z
  .string()
  .regex(/^[A-Za-z0-9._~-]{43,128}$/, 'must be 43-128 unreserved characters');
const deviceId = z.string().regex(/^[A-Za-z0-9._:-]{8,128}$/);

export const mobileDeviceSchema = z.strictObject({
  id: deviceId,
  name: z.string().trim().min(1).max(100).optional(),
  platform: z.enum(['ios', 'android', 'other']),
});

export const mobileAuthorizeSchema = loginSchema.extend({
  client_id: clientId,
  redirect_uri: redirectUri,
  code_challenge: codeChallenge,
  code_challenge_method: z.literal('S256'),
  device: mobileDeviceSchema,
});
export type MobileAuthorizeBody = z.infer<typeof mobileAuthorizeSchema>;

/**
 * ED-105: "Sign in with Google / Microsoft" on the phone. The start is the phone's request of
 * `POST /v1/auth/mobile/authorize` without the email and the password (the provider is the first factor).
 */
export const mobileFederatedStartSchema = mobileAuthorizeSchema
  .omit({ email: true, password: true })
  .strict();
export type MobileFederatedStartBody = z.infer<typeof mobileFederatedStartSchema>;

/** The sealed flow of the start's answer, and the `code` and `state` the provider gave the web callback page. */
export const mobileFederatedCallbackSchema = z.strictObject({
  flow: z.string().regex(/^[A-Za-z0-9_-]{20,4000}$/, 'must be the flow of the start'),
  code: z.string().min(1).max(4096),
  state: z.string().min(16).max(200),
});
export type MobileFederatedCallbackBody = z.infer<typeof mobileFederatedCallbackSchema>;

/** The organisation choice of a phone sign-in with a provider: the same body as the browser's. */
export const mobileFederatedContinueSchema = federatedContinueSchema;

export const mobileAuthorizeMfaSchema = z.strictObject({
  challenge_id: z.string().min(1).max(256),
  method: z.enum(['totp', 'recovery_code']),
  code: z.string().min(1).max(256),
});
export type MobileAuthorizeMfaBody = z.infer<typeof mobileAuthorizeMfaSchema>;

export const mobileTokenSchema = z.discriminatedUnion('grant_type', [
  z.strictObject({
    grant_type: z.literal('authorization_code'),
    code: z.string().min(1).max(256),
    code_verifier: codeVerifier,
    client_id: clientId,
    redirect_uri: redirectUri,
    device_id: deviceId,
  }),
  z.strictObject({
    grant_type: z.literal('refresh_token'),
    refresh_token: z.string().min(1).max(256),
    client_id: clientId,
    device_id: deviceId,
  }),
]);
export type MobileTokenBody = z.infer<typeof mobileTokenSchema>;

export const mobileRevokeSchema = z.strictObject({
  token: z.string().min(1).max(256),
  client_id: clientId,
});

/** What a pending mobile sign-in remembers across the MFA step (stored on `identity.mfa_challenge.mobile_request`). */
export interface MobileAuthRequest {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  device: { id: string; name: string | null; platform: 'ios' | 'android' | 'other' };
}

export const mobileAuthRequestSchema = z.object({
  client_id: clientId,
  redirect_uri: redirectUri,
  code_challenge: codeChallenge,
  device: z.object({
    id: deviceId,
    name: z.string().nullable(),
    platform: z.enum(['ios', 'android', 'other']),
  }),
});
