import { describe, expect, it, vi } from 'vitest';
import { OutboundPolicy } from '../outbound/index.js';
import { type EmailAccount, SettingsUnreadableError } from '../service-settings/index.js';
import { ServiceMailTransport } from './service-transport.js';
import { LOGO_SLOT, renderTemplate } from './templates.js';
import { type MailTransport, messageOptions, UnconfiguredMailTransport } from './transport.js';

const mail = {
  from: 'Server <s@example.com>',
  to: 'a@example.com',
  subject: 's',
  text: 't',
  html: 'h',
};
const fake = () => ({
  deliver: vi.fn<MailTransport['deliver']>().mockResolvedValue({ messageId: '1' }),
  verify: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  close: vi.fn(),
});
const account = (fingerprint: string) => ({ fingerprint }) as EmailAccount;

function setup(server: MailTransport = fake()) {
  const settings = {
    emailAccount: vi.fn<() => Promise<EmailAccount | 'server'>>().mockResolvedValue('server'),
    emailFromConsole: false,
    logo: null as null | { id: string; bytes: Uint8Array; width: number; height: number },
  };
  const opened: Array<ReturnType<typeof fake>> = [];
  const transport = new ServiceMailTransport(settings, server, new OutboundPolicy(), () => {
    opened.push(fake());
    return opened.at(-1)!;
  });
  return { settings, server, opened, transport };
}

describe('ServiceMailTransport (ED-101)', () => {
  it('uses the account in force when the mail is sent', async () => {
    const { settings, server, opened, transport } = setup();
    await transport.deliver(mail);
    expect(server.deliver).toHaveBeenCalledExactlyOnceWith(mail);

    settings.emailAccount.mockResolvedValue(account('one'));
    await transport.deliver(mail);
    await transport.deliver(mail);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.deliver).toHaveBeenCalledTimes(2);

    settings.emailAccount.mockResolvedValue(account('two'));
    await transport.deliver(mail);
    expect(opened[0]!.close).toHaveBeenCalledOnce();
    expect(opened[1]!.deliver).toHaveBeenCalledOnce();

    settings.emailAccount.mockResolvedValue('server');
    await transport.deliver(mail);
    expect(opened[1]!.close).toHaveBeenCalledOnce();
    expect(server.deliver).toHaveBeenCalledTimes(2);
  });

  it("never falls back to the server's account when the console's cannot be read", async () => {
    const { settings, server, transport } = setup();
    settings.emailAccount.mockRejectedValue(new SettingsUnreadableError('The mail account'));
    await expect(transport.deliver(mail)).rejects.toThrow(SettingsUnreadableError);
    expect(server.deliver).not.toHaveBeenCalled();
  });

  it('is not checkable only when no account exists at all', async () => {
    const { settings, transport } = setup(new UnconfiguredMailTransport());
    expect(transport.verify).toBeUndefined();
    settings.emailFromConsole = true;
    settings.emailAccount.mockResolvedValue(account('one'));
    await expect(transport.verify!()).resolves.toBeUndefined();
  });

  it('hands the logo in force over', async () => {
    const { settings, server, transport } = setup();
    settings.logo = { id: 'x', bytes: new Uint8Array([1]), width: 480, height: 120 };
    await transport.deliver(mail);
    expect(server.deliver).toHaveBeenCalledWith({ ...mail, logo: settings.logo });
  });
});

describe('the logo in a mail', () => {
  const rendered = renderTemplate('notification.message', undefined, { title: 'T', body: '$& B' });
  const base = { ...mail, ...rendered };

  it('leaves nothing behind without one', () => {
    expect(rendered.html).toContain(LOGO_SLOT);
    const sent = messageOptions(base, base.from);
    expect(sent.html).not.toContain(LOGO_SLOT);
    expect(sent.html).not.toContain('<img');
    expect(sent.attachments).toBeUndefined();
  });

  it('travels inside the mail, sized for Outlook, and leaves the plain text alone', () => {
    const logo = { bytes: new Uint8Array([1, 2]), width: 480, height: 160 };
    const sent = messageOptions({ ...base, logo }, base.from);
    expect(sent.html).toMatch(/<img src="cid:logo@axemtra" alt="Axemtra" width="144" height="48"/);
    expect(sent.attachments).toEqual([
      expect.objectContaining({ cid: 'logo@axemtra', contentDisposition: 'inline' }),
    ]);
    expect(sent.text).toBe(rendered.text);
    expect(sent.html).toContain('$&amp; B');
  });
});
