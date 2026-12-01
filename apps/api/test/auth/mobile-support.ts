import { createHash, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Client, codeAt } from './support.js';

// M3-AUTH-01 (ED-44): the mobile sign-in as the Expo app performs it.

export const MOBILE_CLIENT = 'assettracker-mobile';
export const MOBILE_REDIRECT = 'assettracker://auth/callback';

/** A PKCE pair (RFC 7636, S256). */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export const newDeviceId = () => `dev-${randomBytes(8).toString('hex')}`;

export interface MobileSession {
  client: Client;
  deviceId: string;
  access: string;
  refresh: string;
  sessionId: string;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function authorizeBody(
  email: string,
  password: string,
  challenge: string,
  deviceId: string,
  extra: Record<string, unknown> = {},
) {
  return {
    email,
    password,
    client_id: MOBILE_CLIENT,
    redirect_uri: MOBILE_REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    device: { id: deviceId, name: 'Test phone', platform: 'android' },
    ...extra,
  };
}

export function codeGrant(code: string, verifier: string, deviceId: string, extra = {}) {
  return {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: MOBILE_CLIENT,
    redirect_uri: MOBILE_REDIRECT,
    device_id: deviceId,
    ...extra,
  };
}

export function refreshGrant(refresh: string, deviceId: string, extra = {}) {
  return {
    grant_type: 'refresh_token',
    refresh_token: refresh,
    client_id: MOBILE_CLIENT,
    device_id: deviceId,
    ...extra,
  };
}

/**
 * The app's sign-in end to end: authorize (and the TOTP step when `totpSecret` is given), then the
 * code for tokens. Returns a Client that sends the access token as `Authorization: Bearer`.
 */
export async function mobileSignIn(
  app: NestFastifyApplication,
  email: string,
  password: string,
  opts: {
    deviceId?: string;
    tenantSlug?: string;
    totpSecret?: Uint8Array;
    totpOffset?: number;
    ip?: string;
  } = {},
): Promise<MobileSession> {
  const client = new Client(app, opts.ip);
  const deviceId = opts.deviceId ?? newDeviceId();
  const { verifier, challenge } = pkcePair();
  let step = await client.post(
    '/v1/auth/mobile/authorize',
    authorizeBody(email, password, challenge, deviceId, {
      ...(opts.tenantSlug ? { tenant_slug: opts.tenantSlug } : {}),
    }),
  );
  if (step.status === 200 && step.body.status === 'mfa_required') {
    if (!opts.totpSecret) throw new Error('mfa_required but no TOTP secret');
    step = await client.post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: step.body.mfa.challenge_id,
      method: 'totp',
      code: codeAt(opts.totpSecret, opts.totpOffset ?? 1),
    });
  }
  if (step.status !== 200 || step.body.status !== 'authorization_code') {
    throw new Error(`authorize failed: ${step.status} ${step.raw}`);
  }
  const token = await client.post(
    '/v1/auth/mobile/token',
    codeGrant(step.body.code, verifier, deviceId),
  );
  if (token.status !== 200) throw new Error(`token failed: ${token.status} ${token.raw}`);
  client.bearer = token.body.access_token;
  return {
    client,
    deviceId,
    access: token.body.access_token,
    refresh: token.body.refresh_token,
    sessionId: token.body.session_id,
    body: token.body,
  };
}
