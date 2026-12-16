import { describe, expect, it } from 'vitest';
import { PasswordService } from '../auth/index.js';
import { SessionService } from '../auth/session.service.js';
import { loadConfig } from '../config/env.js';
import { OperatorAuditService } from './operator-audit.service.js';
import {
  OperatorAuthService,
  OPERATOR_COOKIE,
  OPERATOR_COOKIE_INSECURE,
} from './operator-auth.service.js';

/** ED-58: the operator session never shares a cookie or a CSRF token with a tenant session. */
describe('operator session cookie and CSRF', () => {
  const make = (secure: boolean) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none',
      IDENTITY_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none',
      SESSION_COOKIE_SECURE: String(secure),
    });
    return {
      operator: new OperatorAuthService(
        null,
        {} as never,
        config,
        new PasswordService(config),
        new OperatorAuditService(null),
        {} as never,
      ),
      tenant: new SessionService({} as never, config),
    };
  };
  const token = 'A'.repeat(43);

  it('reads only the operator cookie, never the tenant one', () => {
    const { operator, tenant } = make(true);
    expect(operator.tokenFromCookieHeader(`__Host-at_session=${token}`)).toBeUndefined();
    expect(operator.tokenFromCookieHeader(`at_operator=${token}`)).toBeUndefined();
    expect(
      operator.tokenFromCookieHeader(`__Host-at_session=x${token}; ${OPERATOR_COOKIE}=${token}`),
    ).toBe(token);
    expect(tenant.tokenFromCookieHeader(`${OPERATOR_COOKIE}=${token}`)).toBeUndefined();
    const insecure = make(false);
    expect(insecure.operator.tokenFromCookieHeader(`${OPERATOR_COOKIE_INSECURE}=${token}`)).toBe(
      token,
    );
    expect(
      insecure.tenant.tokenFromCookieHeader(`${OPERATOR_COOKIE_INSECURE}=${token}`),
    ).toBeUndefined();
  });

  it('sets a strict, HttpOnly, Secure __Host- cookie and clears it', () => {
    const { operator } = make(true);
    const cookie = operator.cookieFor(token, new Date(Date.now() + 3_600_000));
    expect(cookie).toMatch(
      /^__Host-at_operator=A+; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=3\d{3}$/,
    );
    expect(operator.clearCookie()).toMatch(/Max-Age=0$/);
    expect(make(false).operator.cookieFor(token, new Date(Date.now() + 1000))).not.toMatch(
      /Secure/,
    );
  });

  it('derives a CSRF token that differs from the tenant session derivation for the same token', () => {
    const { operator, tenant } = make(true);
    expect(operator.csrfFor(token)).not.toBe(tenant.csrfFor(token));
    expect(operator.csrfFor(token)).toBe(operator.csrfFor(token));
  });

  it('answers 404 when the console is not enabled (no operator pool)', async () => {
    const { operator } = make(true);
    await expect(
      operator.login(
        { email: 'a@b.example', password: 'x', code: '123456' },
        { ip: null, userAgent: null, host: null },
      ),
    ).rejects.toMatchObject({ code: 'not-found' });
  });
});
