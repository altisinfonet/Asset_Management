import 'reflect-metadata';
import { MOBILE_FEDERATED_STATE_PREFIX } from '@assettracker/schemas';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../config/env.js';
import { ApiProblem } from '../platform/index.js';
import type { ClientInfo } from './auth-context.js';
import { FederatedService } from './federated.service.js';
import {
  mobileFederatedCallbackSchema,
  mobileFederatedStartSchema,
  type MobileAuthRequest,
} from './mobile-auth.schemas.js';

/**
 * ED-105 without a database: the phone's start and the checks of its callback before anything reaches the provider
 * (the e2e `test/auth/federated-mobile.e2e.test.ts` covers the whole flow against the stand-in provider).
 */

const CHALLENGE = 'A'.repeat(43);
const REQUEST: MobileAuthRequest = {
  client_id: 'assettracker-mobile',
  redirect_uri: 'assettracker://auth/callback',
  code_challenge: CHALLENGE,
  device: { id: 'device-0001', name: null, platform: 'android' },
};
const CLIENT = { ip: '203.0.113.9', userAgent: 'test', host: null } as unknown as ClientInfo;

/** A stand-in secret box: the purpose is part of the box, so another purpose never opens it (like the real one). */
const box = {
  encrypt: async (plain: Uint8Array, context: string) =>
    new Uint8Array([...new TextEncoder().encode(`${context}|`), ...plain]),
  decrypt: async (sealed: Uint8Array, context: string) => {
    const head = new TextEncoder().encode(`${context}|`);
    if (!head.every((b, i) => sealed[i] === b)) throw new Error('wrong purpose');
    return sealed.slice(head.length);
  },
};

function service() {
  const leases = new Set<string>();
  const events: Array<{ eventType: string; detail?: { reason?: string } }> = [];
  const throttle = {
    blockedFor: async () => 0,
    hit: async () => 1,
    attempt: async () => ({ ok: true, counts: [1], refund: async () => undefined }),
    lease: async (bucket: string) => {
      if (leases.has(bucket)) return false;
      leases.add(bucket);
      return true;
    },
  };
  const config = {
    SESSION_COOKIE_SECURE: true,
    GOOGLE_OIDC_CLIENT_ID: 'google-client-id-for-tests',
    GOOGLE_OIDC_CLIENT_SECRET: 'not-a-real-value',
    WEB_BASE_URL: 'https://app.example.test',
    TENANT_HOST_SUFFIX: undefined,
    MICROSOFT_OIDC_TENANT: 'common',
  } as unknown as AppConfig;
  const settings = { oidc: () => 'server', signupEnabled: true };
  const securityLog = { record: async (e: (typeof events)[number]) => void events.push(e) };
  const none = {} as never;
  const svc = new FederatedService(
    none,
    none,
    none,
    none,
    throttle as never,
    securityLog as never,
    settings as never,
    box as never,
    none,
    config,
  );
  // the provider is never reached in these tests: a down provider if it were
  svc.fetcher = async () => {
    throw new Error('offline');
  };
  return { svc, events, leases };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err instanceof ApiProblem ? err.code : String(err);
  }
  return 'resolved';
};

describe("the phone's sign-in with a provider (ED-105)", () => {
  it("starts with the phone marker in the state, the website's redirect and a sealed flow", async () => {
    const { svc } = service();
    const res = await svc.startMobile('google', REQUEST, CLIENT);
    const q = new URL(res.authorization_url).searchParams;
    expect(q.get('state')!.startsWith(MOBILE_FEDERATED_STATE_PREFIX)).toBe(true);
    expect(q.get('redirect_uri')).toBe('https://app.example.test/auth/callback/google/');
    expect(q.get('code_challenge')).not.toBe(CHALLENGE);
    expect(res.expires_in).toBe(600);
    expect(res.flow).toMatch(/^[A-Za-z0-9_-]{20,4000}$/);
    expect(
      mobileFederatedCallbackSchema.safeParse({ flow: res.flow, code: 'c', state: q.get('state') })
        .success,
    ).toBe(true);
    // the browser's start never carries the marker
    const browser = await svc.start('google', 'sign_in', CLIENT);
    const browserState = new URL(browser.body.authorization_url).searchParams.get('state')!;
    expect(browserState.startsWith(MOBILE_FEDERATED_STATE_PREFIX)).toBe(false);
  });

  it('refuses another state and a flow sealed for another purpose, before the provider', async () => {
    const { svc, events } = service();
    const res = await svc.startMobile('google', REQUEST, CLIENT);
    const wrong = await codeOf(
      svc.callbackMobile({ flow: res.flow, code: 'code', state: 'm.another-state-000000' }, CLIENT),
    );
    expect(wrong).toBe('federated-state-invalid');
    const cookie = (await svc.start('google', 'sign_in', CLIENT)).cookie;
    const sealedForBrowser = /=([^;]+);/.exec(cookie)![1]!;
    const state = new URL(res.authorization_url).searchParams.get('state')!;
    const crossed = await codeOf(
      svc.callbackMobile({ flow: sealedForBrowser, code: 'code', state }, CLIENT),
    );
    expect(crossed).toBe('federated-state-invalid');
    expect(events.map((e) => e.detail?.reason)).toEqual(['state', 'no-flow']);
  });

  it("uses a flow once: the second callback is refused, whatever the first one's outcome", async () => {
    const { svc, events, leases } = service();
    const res = await svc.startMobile('google', REQUEST, CLIENT);
    const state = new URL(res.authorization_url).searchParams.get('state')!;
    // the first use reaches the provider (down here)
    expect(await codeOf(svc.callbackMobile({ flow: res.flow, code: 'code', state }, CLIENT))).toBe(
      'federated-provider-error',
    );
    expect(leases.size).toBe(1);
    expect([...leases][0]).toMatch(/^federated-flow:[0-9a-f]{32}$/);
    expect([...leases][0]).not.toContain(state);
    expect(await codeOf(svc.callbackMobile({ flow: res.flow, code: 'code', state }, CLIENT))).toBe(
      'federated-state-invalid',
    );
    expect(events.at(-1)!.detail?.reason).toBe('replay');
  });

  it("the start takes the phone's request without the email and the password, S256 only", () => {
    const body = {
      client_id: REQUEST.client_id,
      redirect_uri: REQUEST.redirect_uri,
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
      device: { id: 'device-0001', platform: 'ios' },
    };
    expect(mobileFederatedStartSchema.safeParse(body).success).toBe(true);
    expect(mobileFederatedStartSchema.safeParse({ ...body, tenant_slug: 'acme' }).success).toBe(
      true,
    );
    expect(
      mobileFederatedStartSchema.safeParse({ ...body, code_challenge_method: 'plain' }).success,
    ).toBe(false);
    expect(mobileFederatedStartSchema.safeParse({ ...body, password: 'x' }).success).toBe(false);
    expect(mobileFederatedStartSchema.safeParse({ ...body, email: 'a@b.example' }).success).toBe(
      false,
    );
  });
});
