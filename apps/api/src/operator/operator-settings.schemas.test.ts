import { describe, expect, it } from 'vitest';
import {
  emailDraftSchema,
  generalSettingsSchema,
  storageBrowserSchema,
  storageDraftSchema,
} from './operator-settings.schemas.js';
import { secretHint } from './settings-tab.js';

const email = {
  host: 'SMTP.Example.com ',
  port: 587,
  security: 'starttls',
  username: 'mailer',
  from_name: 'Axemtra',
  from_email: 'no-reply@example.com',
  code: '123456',
};
const general = {
  support_email: null,
  signup: 'server',
  company: null,
  google: null,
  microsoft: null,
  code: '123456',
};
const company = { legal_name: 'Us', address: 'Here', gstin: null, state_code: '27' };
/** A made-up GSTIN with the right check character. */
const GSTIN = (() => {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const body = '27AAAAA0000A1Z';
  let sum = 0;
  [...body].forEach((c, i) => {
    const v = chars.indexOf(c) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  });
  return body + chars[(36 - (sum % 36)) % 36];
})();

describe('the Settings bodies (ED-101)', () => {
  it('takes a mail server by its name or address only', () => {
    expect(emailDraftSchema.parse(email).host).toBe('smtp.example.com');
    for (const host of ['10.0.0.1', '::1', 'localhost', 'mail']) {
      expect(emailDraftSchema.safeParse({ ...email, host }).success, host).toBe(true);
    }
    for (const host of [
      'smtp://a.example.com',
      'a.example.com:25',
      'user@a.example.com',
      'a example.com',
      '-a.example.com',
      'a..example.com',
      '',
    ]) {
      expect(emailDraftSchema.safeParse({ ...email, host }).success, host).toBe(false);
    }
  });

  it('takes no line break in what becomes a mail header', () => {
    for (const field of ['from_name', 'from_email', 'username']) {
      const value = 'a@example.com\r\nBcc: b@example.com';
      expect(emailDraftSchema.safeParse({ ...email, [field]: value }).success, field).toBe(false);
    }
  });

  it('takes a CIN in capitals, refuses another shape, and none is null', () => {
    const parse = (cin?: string | null) =>
      generalSettingsSchema.safeParse({
        support_email: null,
        signup: 'server',
        company: { ...company, ...(cin === undefined ? {} : { cin }) },
        google: null,
        microsoft: null,
        code: '123456',
      });
    expect(parse(' u72300wb2013ptc194891 ').data?.company?.cin).toBe('U72300WB2013PTC194891');
    expect(parse().data?.company?.cin).toBeNull();
    expect(parse(null).success).toBe(true);
    expect(parse('U72300WB2013').success).toBe(false);
  });

  it('checks the GSTIN and its state', () => {
    const ok = (c: object) => generalSettingsSchema.safeParse({ ...general, company: c }).success;
    expect(ok(company)).toBe(true);
    expect(ok({ ...company, gstin: GSTIN })).toBe(true);
    expect(ok({ ...company, gstin: GSTIN, state_code: '29' })).toBe(false);
    expect(ok({ ...company, gstin: `${GSTIN.slice(0, 14)}${GSTIN[14] === '0' ? '1' : '0'}` })).toBe(
      false,
    );
    expect(ok({ ...company, state_code: '55' })).toBe(false);
  });

  it('takes a storage account as its parts, never an address', () => {
    const s3 = {
      provider: 's3',
      bucket: 'acme-files',
      region: 'ap-south-1',
      access_key_id: 'an-access-key',
      code: '123456',
    };
    const { region: _region, ...shared } = s3;
    const r2 = { ...shared, provider: 'r2', account_id: 'a1'.repeat(16), jurisdiction: 'default' };
    const ok = (account: object) => storageDraftSchema.safeParse(account).success;
    expect(ok(s3)).toBe(true);
    expect(ok(r2)).toBe(true);
    for (const extra of [{ endpoint: 'https://files.example' }, { account_id: 'a1'.repeat(16) }]) {
      expect(ok({ ...s3, ...extra }), JSON.stringify(extra)).toBe(false);
    }
    for (const bad of [
      { bucket: 'Acme' },
      { bucket: 'a' },
      { bucket: 'acme/files' },
      { bucket: 'x@files.example' },
      { region: 'mumbai.evil.example' },
      { region: 'ap-south-1/' },
      { access_key_id: 'with space' },
      { secret_key: 'line\nbreak-in-the-key' },
    ]) {
      expect(ok({ ...s3, ...bad }), JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [
      { account_id: 'evil.example/' },
      { account_id: 'A1'.repeat(16) },
      { jurisdiction: 'moon' },
      { region: 'ap-south-1' },
    ]) {
      expect(ok({ ...r2, ...bad }), JSON.stringify(bad)).toBe(false);
    }
    expect(storageBrowserSchema.safeParse({ result: 'ok' }).success).toBe(true);
    expect(storageBrowserSchema.safeParse({ result: 'fine' }).success).toBe(false);
  });

  it('shows the end of a long secret only', () => {
    expect(secretHint('0123456789ab')).toBe('89ab');
    expect(secretHint('0123456789a')).toBeNull();
  });
});
