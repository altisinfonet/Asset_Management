import { describe, expect, it } from 'vitest';
import { resolveLocale, translator } from './i18n.js';
import {
  TEMPLATE_IDS,
  TemplateDataError,
  UnknownTemplateError,
  parseTemplateData,
  renderTemplate,
} from './templates.js';
import { mailDay } from './time.js';

const SAMPLE: Record<string, Record<string, unknown>> = {
  'auth.invitation': {
    tenantName: 'Acme <Corp>',
    inviterName: 'Ada',
    inviteeName: 'Bob',
    acceptUrl: 'https://app.example.com/accept?token=T0K3N&x=1',
    expiresAt: '2026-12-01',
    siteUrl: 'https://site.example.com/',
  },
  'auth.password-reset': { resetUrl: 'https://app.example.com/reset?token=R3S3T', userName: 'Bob' },
  'auth.mfa-enabled': {
    userName: 'Bob',
    occurredAt: '2026-11-18 10:00 UTC',
    securityUrl: 'https://app.example.com/security',
  },
  'notification.message': {
    title: 'A file you uploaded was blocked',
    body: 'invoice.pdf was removed: Win.Test.EICAR_HDB-1.',
    items: ['Low stock: Toner', 'Overdue: LAP-0001'],
    url: 'https://app.example.com/assets/view?id=1',
  },
  'auth.new-login': {
    userName: 'Bob',
    occurredAt: '2026-11-18 10:00 UTC',
    ip: '203.0.113.7',
    userAgent: 'Mozilla/5.0 <script>alert(1)</script>',
    securityUrl: 'https://app.example.com/sessions',
  },
  'auth.account-deletion-scheduled': {
    userName: 'Bob',
    tenantName: 'Acme',
    eraseOn: '2026-12-17',
    cancelUrl: 'https://app.example.com/account-deletion/cancel?token=C4NC3L',
  },
  'auth.account-deletion-confirm': {
    userName: 'Bob',
    tenantName: 'Globex',
    confirmUrl: 'https://app.example.com/account-deletion/confirm?token=C0NF1RM',
    expiresAt: '2026-12-13 10:00 UTC',
  },
};

describe('mail templates (M1-PLAT-09)', () => {
  it('ships the auth templates and the generic notification template', () => {
    expect(TEMPLATE_IDS.sort()).toEqual([
      'auth.account-deletion-confirm',
      'auth.account-deletion-scheduled',
      'auth.invitation',
      'auth.mfa-enabled',
      'auth.new-login',
      'auth.password-reset',
      'custody.receipt-request',
      'notification.message',
      'support.request',
      'support.request-received',
    ]);
  });

  it('a Contact support message: the facts for support, the text as written, escaped; a confirmation to the person (ED-83)', () => {
    const message = 'Labels print blank.\nWe tried <b>two</b> rolls & a new driver.';
    const support = renderTemplate(
      'support.request',
      'en',
      parseTemplateData('support.request', {
        reference: 'SR-0H2K9TQZ',
        category: 'problem',
        message,
        organisationName: 'Acme Schools',
        organisationSlug: 'acme-schools',
        organisationId: '0193c1a0-0000-7000-8000-000000000001',
        userName: 'Ada',
        userEmail: 'ada@acme.example',
        userRoles: 'Administrator',
        plan: 'Pro (card)',
        appVersion: '0.6.7',
        serverVersion: '0.6.7 (abc1234)',
        userAgent: 'Mozilla/5.0',
        sentAt: '2026-12-11T09:30:00.000Z',
      }),
    );
    expect(support.subject).toBe('[SR-0H2K9TQZ] Something is not working from Acme Schools');
    expect(support.text).toContain('Organisation: Acme Schools (slug acme-schools, id 0193c1a0-');
    expect(support.text).toContain('From: Ada <ada@acme.example>');
    expect(support.text).toContain('Plan: Pro (card)');
    expect(support.text).toContain(message);
    expect(support.html).toContain('We tried &lt;b&gt;two&lt;/b&gt; rolls &amp; a new driver.');
    expect(support.html).not.toContain('<b>two</b>');

    const person = renderTemplate(
      'support.request-received',
      'en',
      parseTemplateData('support.request-received', {
        userName: 'Ada',
        reference: 'SR-0H2K9TQZ',
        message,
      }),
    );
    expect(person.subject).toBe('We received your message SR-0H2K9TQZ');
    expect(person.text).toContain('Hello Ada,');
    expect(person.text).toContain('We reply by email to this address.');
    expect(person.text).toContain(message);
    expect(() =>
      parseTemplateData('support.request', { reference: 'SR-1', category: 'sales' }),
    ).toThrow(TemplateDataError);
  });

  it.each(Object.keys(SAMPLE))('%s renders subject, plain text and HTML', (template) => {
    const data = parseTemplateData(template, SAMPLE[template]);
    const mail = renderTemplate(template, 'en', data);
    expect(mail.subject.length).toBeGreaterThan(5);
    expect(mail.subject).not.toMatch(/[\r\n{}]/);
    expect(mail.text).toMatch(/Axemtra/);
    expect(mail.html).toMatch(/^<!doctype html>/);
    expect(mail.html).toContain('<a href=');
    // the call-to-action link is in BOTH parts
    const link = Object.values(SAMPLE[template]!).find((v) => String(v).startsWith('https://'));
    expect(mail.text).toContain(String(link));
    expect(mail.html).toContain(String(link).replace(/&/g, '&amp;'));
    expect(mail.locale).toBe('en');
  });

  it("MFA turned on: the time is a placeholder of a whole sentence in the reader's language, never glued on", () => {
    const at = '18.11.2026, 10:00 (Europe/Berlin)';
    const en = renderTemplate('auth.mfa-enabled', 'en', { method: 'totp', occurredAt: at });
    expect(en.text).toContain(
      `Two-factor authentication (authenticator app) was turned on for your Axemtra account on ${at}.`,
    );
    const de = renderTemplate('auth.mfa-enabled', 'de', { method: 'totp', occurredAt: at });
    expect(de.text).toContain(`wurde am ${at} für Ihr Axemtra-Konto aktiviert.`);
    const without = renderTemplate('auth.mfa-enabled', 'en', { method: 'passkey' });
    expect(without.text).toContain(
      'Two-factor authentication (passkey) was turned on for your Axemtra account.',
    );
  });

  it('an account deletion by an administrator has no cancel link and says whom to ask (ED-80)', () => {
    const mail = renderTemplate(
      'auth.account-deletion-scheduled',
      'en',
      parseTemplateData('auth.account-deletion-scheduled', {
        tenantName: 'Acme',
        eraseOn: '2026-12-17',
        byAdministrator: true,
      }),
    );
    expect(mail.text).toContain('An administrator of Acme deleted your Axemtra account');
    expect(mail.text).toContain('ask an administrator of Acme before 2026-12-17');
    expect(mail.html).not.toContain('<a href=');
  });

  it('0.8.6 (F-6): the invitation links the Terms of Service and the Privacy policy in its language', () => {
    const data = parseTemplateData('auth.invitation', SAMPLE['auth.invitation']);
    const en = renderTemplate('auth.invitation', 'en', data);
    expect(en.text).toContain(
      'When you accept the invitation, you agree to the Terms of Service (https://site.example.com/terms/) and the Privacy policy (https://site.example.com/privacy/).',
    );
    expect(en.html).toContain(
      '<a href="https://site.example.com/terms/" style="color:#1f4fd8">Terms of Service</a>',
    );
    expect(en.html).toContain(
      '<a href="https://site.example.com/privacy/" style="color:#1f4fd8">Privacy policy</a>',
    );
    for (const [locale, prefix] of [
      ['hi', '/hi'],
      ['es', '/es'],
      ['fr', '/fr'],
      ['de', '/de'],
      ['ar', '/ar'],
      ['en-GB', ''],
    ] as const) {
      const mail = renderTemplate('auth.invitation', locale, data);
      expect(mail.text).toContain(`https://site.example.com${prefix}/terms/`);
      expect(mail.text).toContain(`https://site.example.com${prefix}/privacy/`);
      expect(mail.html).toContain(`<a href="https://site.example.com${prefix}/terms/"`);
      expect(mail.text).not.toMatch(/[\uE000-\uE0FF]|\{(terms|privacy)\}/u);
    }
    expect(renderTemplate('auth.invitation', 'de', data).html).toContain(
      '>Nutzungsbedingungen</a>',
    );
    // without the website's address (an older queued mail) the line is left out
    const { siteUrl: _s, ...old } = SAMPLE['auth.invitation']!;
    const plain = renderTemplate(
      'auth.invitation',
      'en',
      parseTemplateData('auth.invitation', old),
    );
    expect(plain.text).not.toContain('Terms of Service');
    expect(() =>
      parseTemplateData('auth.invitation', { ...old, siteUrl: 'javascript:alert(1)' }),
    ).toThrow(/siteUrl/);
  });

  it("the receiver's confirmation link (ED-109): one Open button, every language filled in, Latin digits in Bengali, Arabic right to left", () => {
    const at = new Date('2026-12-23T10:00:00Z');
    const data = (locale: string) =>
      parseTemplateData('custody.receipt-request', {
        tenantName: 'Acme School',
        handedOverBy: 'Rahul Das',
        asset: 'CB-014 (Chromebook 04)',
        handedOverOn: mailDay(at, 'Asia/Kolkata', locale),
        confirmUrl: 'https://app.example.com/confirm-receipt?token=R3C31PT',
        expiresOn: mailDay(new Date('2027-01-06T10:00:00Z'), 'Asia/Kolkata', locale),
      });
    const en = renderTemplate('custody.receipt-request', 'en', data('en-IN'));
    expect(en.subject).toBe('Please confirm you received CB-014 (Chromebook 04)');
    expect(en.text).toContain('Rahul Das gave you CB-014 (Chromebook 04) on');
    expect(en.text).toContain('Opening the link changes nothing: you answer on the page.');
    expect(en.text).toContain('Sent for Acme School.');
    expect(en.html.match(/font-weight:600">[^<]*<\/a>/g)).toEqual(['font-weight:600">Open</a>']);
    expect(en.html).toContain('https://app.example.com/confirm-receipt?token=R3C31PT');
    for (const [language, locale] of [
      ['en', 'en-IN'],
      ['hi', 'hi-IN'],
      ['es', 'es-ES'],
      ['fr', 'fr-FR'],
      ['de', 'de-DE'],
      ['ar', 'ar-EG'],
      ['bn', 'bn-IN'],
    ] as const) {
      const mail = renderTemplate('custody.receipt-request', language, data(locale));
      expect(mail.locale).toBe(language);
      expect(`${mail.subject}${mail.text}${mail.html}`, language).not.toMatch(/\{\w+\}/);
    }
    const bnDay = mailDay(at, 'Asia/Kolkata', 'bn-IN');
    expect(bnDay).not.toMatch(/[০-৯]/);
    const bn = renderTemplate('custody.receipt-request', 'bn', data('bn-IN'));
    expect(bn.text).toContain(bnDay);
    expect(bn.text).not.toMatch(/[০-৯]/);
    expect(renderTemplate('custody.receipt-request', 'ar', data('ar-EG')).html).toContain(
      'dir="rtl"',
    );
    expect(en.html).not.toContain('dir="rtl"');
  });

  it('escapes interpolated values in HTML but not in the text part', () => {
    const data = parseTemplateData('auth.invitation', SAMPLE['auth.invitation']);
    const mail = renderTemplate('auth.invitation', 'en', data);
    expect(mail.html).toContain('Acme &lt;Corp&gt;');
    expect(mail.html).not.toContain('Acme <Corp>');
    expect(mail.text).toContain('Acme <Corp>');
    const login = renderTemplate(
      'auth.new-login',
      'en',
      parseTemplateData('auth.new-login', SAMPLE['auth.new-login']),
    );
    expect(login.html).not.toContain('<script>');
    expect(login.html).toContain('&lt;script&gt;');
  });

  it('validates data: missing fields, bad urls, javascript: links, unknown templates', () => {
    expect(() => parseTemplateData('auth.invitation', { tenantName: 'x' })).toThrow(
      TemplateDataError,
    );
    expect(() =>
      parseTemplateData('auth.password-reset', { resetUrl: 'javascript:alert(1)' }),
    ).toThrow(TemplateDataError);
    expect(() => parseTemplateData('auth.password-reset', { resetUrl: 'not a url' })).toThrow(
      /resetUrl/,
    );
    expect(() => parseTemplateData('auth.nope', {})).toThrow(UnknownTemplateError);
    expect(() => renderTemplate('auth.nope', 'en', {})).toThrow(UnknownTemplateError);
  });

  it('applies defaults (reset validity, MFA method)', () => {
    expect(
      parseTemplateData('auth.password-reset', { resetUrl: 'https://a.example/r' }),
    ).toMatchObject({
      expiresInMinutes: 60,
    });
    expect(parseTemplateData('auth.mfa-enabled', {})).toMatchObject({ method: 'totp' });
  });
});

describe('i18n mechanism', () => {
  it('falls back from exact tag to language to English', () => {
    expect(resolveLocale('en')).toBe('en');
    expect(resolveLocale('en-GB')).toBe('en');
    expect(resolveLocale('hi-IN')).toBe('hi');
    expect(resolveLocale('de-DE')).toBe('de'); // the German catalogue (0.8.1)
    expect(resolveLocale('ja-JP')).toBe('en'); // no Japanese catalogue
    expect(resolveLocale(undefined)).toBe('en');
    expect(resolveLocale('x; drop table')).toBe('en');
  });

  it('interpolates placeholders and returns the key for a missing message', () => {
    const t = translator('en');
    expect(t('common.greeting.named', { name: 'Ada' })).toBe('Hello Ada,');
    expect(t('no.such.key')).toBe('no.such.key');
  });

  it('renders an unsupported locale in English instead of failing', () => {
    const mail = renderTemplate('auth.password-reset', 'ja-JP', {
      resetUrl: 'https://a.example/r',
      expiresInMinutes: 30,
    });
    expect(mail.locale).toBe('en');
    expect(mail.text).toContain('30 minutes');
  });
});
