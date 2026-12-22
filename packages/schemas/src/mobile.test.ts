import { describe, expect, it } from 'vitest';
import {
  capabilitiesResponseSchema,
  MOBILE_FEDERATED_RETURN_URL,
  mobileFederatedReturnUrl,
  normalizeServerUrl,
  versionAtLeast,
} from './mobile.js';

describe('normalizeServerUrl', () => {
  it('adds https and drops the path, query and trailing slash', () => {
    expect(normalizeServerUrl(' assets.example.org/v1/?x=1 ', { allowHttp: false })).toEqual({
      ok: true,
      url: 'https://assets.example.org',
    });
  });

  it('keeps a port', () => {
    expect(normalizeServerUrl('https://a.example:8443/', { allowHttp: false })).toEqual({
      ok: true,
      url: 'https://a.example:8443',
    });
  });

  it('refuses plain http unless allowed (development builds and Expo Go)', () => {
    expect(normalizeServerUrl('http://192.168.1.101:3000', { allowHttp: false })).toEqual({
      ok: false,
      reason: 'https-required',
    });
    expect(normalizeServerUrl('http://192.168.1.101:3000', { allowHttp: true })).toEqual({
      ok: true,
      url: 'http://192.168.1.101:3000',
    });
  });

  it('refuses empty input, other schemes and credentials in the URL', () => {
    expect(normalizeServerUrl('  ', { allowHttp: true })).toEqual({ ok: false, reason: 'empty' });
    expect(normalizeServerUrl('ftp://x.example', { allowHttp: true })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(normalizeServerUrl('https://u:p@x.example', { allowHttp: true })).toEqual({
      ok: false,
      reason: 'has-credentials',
    });
    expect(normalizeServerUrl('https://', { allowHttp: true }).ok).toBe(false);
  });
});

describe('versionAtLeast', () => {
  it('compares numerically', () => {
    expect(versionAtLeast('0.3.1', '0.3.1')).toBe(true);
    expect(versionAtLeast('0.10.0', '0.9.9')).toBe(true);
    expect(versionAtLeast('0.3.0', '0.3.1')).toBe(false);
  });
});

describe('capabilities', () => {
  it('parses the document the API serves', () => {
    const doc = {
      product: 'assettracker',
      api_version: 'v1',
      server_version: '0.3.1',
      mobile: {
        min_app_version: '0.3.1',
        client_id: 'assettracker-mobile',
        redirect_uris: ['assettracker://auth/callback'],
        pkce_methods: ['S256'],
        grant_types: ['authorization_code', 'refresh_token'],
        sign_in_methods: ['password'],
        mfa_methods: ['totp', 'recovery_code'],
        access_token_ttl_seconds: 900,
      },
    };
    expect(capabilitiesResponseSchema.parse(doc).mobile.client_id).toBe('assettracker-mobile');
    expect(() => capabilitiesResponseSchema.parse({ ...doc, product: 'other' })).toThrow();
  });
});

describe('mobileFederatedReturnUrl (ED-105)', () => {
  it('hands only the code and the state (or the error) to the app', () => {
    const params = new URLSearchParams('code=c%2B1&state=m.abc&scope=openid&authuser=0&iss=x');
    expect(mobileFederatedReturnUrl(params)).toBe(
      `${MOBILE_FEDERATED_RETURN_URL}?code=c%2B1&state=m.abc`,
    );
    expect(
      mobileFederatedReturnUrl(
        new URLSearchParams('error=access_denied&error_description=No+thanks&state=m.x'),
      ),
    ).toBe(
      'assettracker://auth/federated?state=m.x&error=access_denied&error_description=No+thanks',
    );
  });
});
