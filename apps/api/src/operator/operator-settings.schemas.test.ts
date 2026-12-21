import { describe, expect, it } from 'vitest';
import { emailDraftSchema, generalSettingsSchema } from './operator-settings.schemas.js';
import { secretHint } from './operator-settings.service.js';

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

  it('shows the end of a long secret only', () => {
    expect(secretHint('0123456789ab')).toBe('89ab');
    expect(secretHint('0123456789a')).toBeNull();
  });
});
