import { randomBytes } from 'node:crypto';
import type { LookupFunction } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { OutboundPolicy } from '../outbound/index.js';
import type { EmailAccount } from '../service-settings/index.js';
import { FakeSmtp, type FakeSmtpOptions, trust } from '../../test/support/fake-smtp.js';
import {
  ConsoleSmtpTransport,
  describeSmtpError,
  guardedConnect,
  hostRefused,
  SmtpDeliveryError,
} from './console-smtp.js';

/** The console's mail account (ED-101): encrypted always, no private address, no password in an error. */
const password = randomBytes(12).toString('base64url');
const local = new OutboundPolicy('localhost');
const mail = {
  from: 'ignored@server.example',
  to: 'someone@example.com',
  subject: 'Hello\r\nBcc: other@example.com',
  text: 'Plain text',
  html: '<p>HTML</p>',
};

const clean: Array<() => unknown> = [];
afterEach(async () => {
  for (const f of clean.splice(0).reverse()) await f();
});

async function server(options: Partial<FakeSmtpOptions> = {}, trusted = true): Promise<FakeSmtp> {
  const smtp = await new FakeSmtp({
    security: 'starttls',
    username: 'mailer',
    password,
    ...options,
  }).start();
  clean.push(() => smtp.stop());
  if (trusted) clean.push(trust(smtp.certificate));
  return smtp;
}

const accountOf = (smtp: FakeSmtp, more: Partial<EmailAccount> = {}): EmailAccount => ({
  host: 'localhost',
  port: smtp.port,
  security: 'starttls',
  username: 'mailer',
  password,
  from_name: 'Acme "Assets", Ltd',
  from_email: 'assets@acme.example',
  fingerprint: '',
  ...more,
});

function open(account: EmailAccount, policy = local): ConsoleSmtpTransport {
  const transport = new ConsoleSmtpTransport(account, policy);
  clean.push(() => transport.close());
  return transport;
}

const failure = async (p: Promise<unknown>): Promise<SmtpDeliveryError> => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SmtpDeliveryError);
  return err as SmtpDeliveryError;
};

describe('the mail account of the operator console', () => {
  it.each(['tls', 'starttls'] as const)('sends over %s as the sender of the account', async (s) => {
    const smtp = await server({ security: s });
    await open(accountOf(smtp, { security: s })).deliver(mail);
    expect(smtp.messages).toHaveLength(1);
    const [sent] = smtp.messages;
    expect(sent).toMatchObject({ from: 'assets@acme.example', to: ['someone@example.com'] });
    expect(sent!.data).toMatch(/^From: .*Acme.*<assets@acme\.example>/m);
    // a line break in the subject starts no header of its own
    expect(sent!.data).not.toMatch(/^Bcc:/m);
  });

  it('never says the password before the connection is encrypted', async () => {
    const smtp = await server();
    await open(accountOf(smtp)).deliver(mail);
    expect(smtp.inTheClear.map((l) => l.split(' ')[0])).toEqual(['EHLO', 'STARTTLS']);

    const bare = await server({ withoutStarttls: true });
    const err = await failure(open(accountOf(bare)).deliver(mail));
    expect(err.plain).toContain('STARTTLS');
    expect(bare.inTheClear.join('\n')).not.toContain('AUTH');
    expect(bare.messages).toHaveLength(0);
  });

  it('does not trust a certificate nobody vouches for', async () => {
    const smtp = await server({ security: 'tls' }, false);
    const err = await failure(open(accountOf(smtp, { security: 'tls' })).deliver(mail));
    expect(err.plain).toMatch(/certificate of localhost could not be trusted/);
    expect(smtp.messages).toHaveLength(0);
  });

  it('keeps the password out of the error of a server that repeats it', async () => {
    const smtp = await server({ echoCredentials: true });
    const wrong = randomBytes(12).toString('base64url');
    const err = await failure(open(accountOf(smtp, { password: wrong })).deliver(mail));
    expect(err.plain).toContain('did not accept the user name or the password');
    for (const text of [err.message, err.plain, JSON.stringify(err), String(err.stack)]) {
      expect(text).not.toContain(wrong);
      expect(text).not.toContain(Buffer.from(`\0mailer\0${wrong}`).toString('base64'));
    }
  });

  it('connects to no private address, whatever the name resolves to', async () => {
    const smtp = await server();
    const strict = new OutboundPolicy();
    const err = await failure(open(accountOf(smtp), strict).deliver(mail));
    expect(err.plain).toContain('private or reserved network');
    expect(smtp.connections).toBe(0);

    expect(hostRefused('127.0.0.1', 25, strict)).toBe(true);
    expect(hostRefused('::1', 25, strict)).toBe(true);
    expect(hostRefused('169.254.169.254', 80, strict)).toBe(true);
    expect(hostRefused('10.1.2.3', 25, new OutboundPolicy('10.0.0.0/8'))).toBe(false);
    expect(hostRefused('10.1.2.3', 25, new OutboundPolicy('10.1.2.3:25'))).toBe(false);
    expect(hostRefused('10.1.2.3', 26, new OutboundPolicy('10.1.2.3:25'))).toBe(true);
    expect(hostRefused('8.8.8.8', 25, strict)).toBe(false);
  });

  it('passes a refusal of the lookup on (the check at connect time)', async () => {
    const refuse: LookupFunction = (_host, _options, callback) =>
      callback(Object.assign(new Error('blocked address 10.0.0.9'), { code: 'EBLOCKED' }), '', 4);
    await expect(
      guardedConnect('mail.example.com', 25, new OutboundPolicy(), refuse),
    ).rejects.toThrow('blocked address');
  });

  it('says in plain words what is wrong', () => {
    const account = accountOf({ port: 587 } as FakeSmtp, { host: 'mail.example.com' });
    const say = (code: string, message = 'x') =>
      describeSmtpError(Object.assign(new Error(message), { code }), account);
    expect(say('ENOTFOUND')).toContain('No server was found');
    expect(say('ECONNREFUSED')).toContain('refused the connection');
    expect(say('ETIMEDOUT')).toContain('did not answer in time');
    expect(say('ETLS', 'wrong version number')).toContain('TLS is usually port 465');
    expect(say('EENVELOPE')).toContain('sender or the recipient');
  });
});
