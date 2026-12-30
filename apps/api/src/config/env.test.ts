import { describe, expect, it } from 'vitest';
import { CHECKOUT_NAME } from '../billing/engine.service.js';
import { PRODUCT_NAME } from '../mail/templates.js';
import { ConfigError, loadConfig } from './env.js';

const dbUrl = 'postgres://app:dev@localhost:6432/app';
const idUrl = 'postgres://app_identity:dev@localhost:6432/app';
/** What the api role needs: the runtime pool and the sign-in pool (M4-DB-01, ED-61). */
const api = { DATABASE_URL: dbUrl, IDENTITY_DATABASE_URL: idUrl };

describe('the product name (ED-100)', () => {
  it('is Axemtra by default: authenticator issuer, mail sender, mail texts and checkout', () => {
    const config = loadConfig({ ...api });
    expect(config.TOTP_ISSUER).toBe('Axemtra');
    expect(config.MAIL_FROM).toMatch(/^Axemtra </);
    expect(PRODUCT_NAME).toBe('Axemtra');
    expect(CHECKOUT_NAME).toBe('Axemtra');
  });

  it('the issuer and the sender stay configurable', () => {
    const config = loadConfig({
      ...api,
      TOTP_ISSUER: 'Acme Assets',
      MAIL_FROM: 'Acme <no-reply@acme.test>',
    });
    expect(config.TOTP_ISSUER).toBe('Acme Assets');
    expect(config.MAIL_FROM).toBe('Acme <no-reply@acme.test>');
  });
});

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig({ ...api });
    expect(config).toMatchObject({
      APP_ROLE: 'api',
      PORT: 3000,
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      DB_POOL_MAX: 20,
      GIT_SHA: 'dev',
    });
  });

  it('coerces numbers and treats empty strings as unset', () => {
    const config = loadConfig({ ...api, PORT: '8080', LOG_LEVEL: '' });
    expect(config.PORT).toBe(8080);
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('requires DATABASE_URL for the api role', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('requires MIGRATOR_DATABASE_URL (not DATABASE_URL) for the migrate role', () => {
    expect(() => loadConfig({ APP_ROLE: 'migrate', DATABASE_URL: dbUrl })).toThrow(
      /MIGRATOR_DATABASE_URL/,
    );
    expect(
      loadConfig({ APP_ROLE: 'migrate', MIGRATOR_DATABASE_URL: 'postgres://m:dev@db:5432/app' })
        .APP_ROLE,
    ).toBe('migrate');
  });

  it('rejects an unknown role and a non-postgres URL', () => {
    expect(() => loadConfig({ APP_ROLE: 'nope', ...api })).toThrow(/APP_ROLE/);
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
  });

  it('requires IDENTITY_DATABASE_URL for the api and the scheduler, not the worker (M4-DB-01, B.139)', () => {
    expect(() => loadConfig({ DATABASE_URL: dbUrl })).toThrow(/IDENTITY_DATABASE_URL/);
    expect(loadConfig({ ...api }).IDENTITY_DATABASE_URL).toBe(idUrl);
    expect(() => loadConfig({ ...api, IDENTITY_DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
    // the worker never gets the sign-in pool
    expect(loadConfig({ APP_ROLE: 'worker', DATABASE_URL: dbUrl }).IDENTITY_DATABASE_URL).toBe(
      undefined,
    );
    // the scheduler's billing jobs need it: without it the scheduler refuses to start, it never skips renewals
    const scheduler = {
      APP_ROLE: 'scheduler',
      DATABASE_URL: dbUrl,
      MAINTENANCE_DATABASE_URL: 'postgres://app_owner:dev@postgres:5432/app',
    };
    expect(() => loadConfig(scheduler)).toThrow(/IDENTITY_DATABASE_URL/);
    expect(loadConfig({ ...scheduler, IDENTITY_DATABASE_URL: idUrl }).APP_ROLE).toBe('scheduler');
  });
});

describe('retention (M4-DB-02, ED-62)', () => {
  it('keeps a cancelled organisation 30 days or longer, as the Privacy policy says (B.162)', () => {
    expect(loadConfig({ ...api }).ORGANISATION_CANCEL_RETENTION_DAYS).toBe(30);
    expect(() => loadConfig({ ...api, ORGANISATION_CANCEL_RETENTION_DAYS: '29' })).toThrow(
      /ORGANISATION_CANCEL_RETENTION_DAYS/,
    );
  });

  it('keeps 36 months of audit log and 84 of asset history by default, never less than 12', () => {
    const c = loadConfig({ ...api });
    expect(c.AUDIT_LOG_RETENTION_MONTHS).toBe(36);
    expect(c.ASSET_HISTORY_RETENTION_MONTHS).toBe(84);
    expect(c.RETENTION_DATABASE_URL).toBeUndefined();
    expect(() => loadConfig({ ...api, AUDIT_LOG_RETENTION_MONTHS: '11' })).toThrow(
      /AUDIT_LOG_RETENTION_MONTHS/,
    );
    expect(
      loadConfig({
        APP_ROLE: 'scheduler',
        ...api,
        MAINTENANCE_DATABASE_URL: 'postgres://app_owner:dev@postgres:5432/app',
        RETENTION_DATABASE_URL: 'postgres://app_retention:dev@pgbouncer:6432/app',
        ASSET_HISTORY_RETENTION_MONTHS: '120',
      }).ASSET_HISTORY_RETENTION_MONTHS,
    ).toBe(120);
  });
});

describe('SESSION_COOKIE_SECURE', () => {
  it('defaults to true', () => {
    expect(loadConfig({ ...api }).SESSION_COOKIE_SECURE).toBe(true);
  });

  it('can be turned off in development and test', () => {
    for (const NODE_ENV of ['development', 'test']) {
      expect(
        loadConfig({ ...api, NODE_ENV, SESSION_COOKIE_SECURE: 'false' }).SESSION_COOKIE_SECURE,
      ).toBe(false);
    }
  });

  it('is refused when false and NODE_ENV=production', () => {
    expect(() =>
      loadConfig({ ...api, NODE_ENV: 'production', SESSION_COOKIE_SECURE: 'false' }),
    ).toThrow(/SESSION_COOKIE_SECURE.*production/);
    expect(
      loadConfig({ ...api, NODE_ENV: 'production', SESSION_COOKIE_SECURE: 'true' })
        .SESSION_COOKIE_SECURE,
    ).toBe(true);
  });
});

describe('the stand-ins of the storage providers (ED-102)', () => {
  it('are for tests: refused when NODE_ENV=production', () => {
    for (const name of ['STORAGE_R2_ENDPOINT_BASE', 'STORAGE_S3_ENDPOINT_BASE'] as const) {
      const env = { ...api, [name]: 'http://localhost:9100' };
      expect(loadConfig(env)[name]).toBe('http://localhost:9100');
      expect(() => loadConfig({ ...env, NODE_ENV: 'production' })).toThrow(new RegExp(name));
    }
  });
});
