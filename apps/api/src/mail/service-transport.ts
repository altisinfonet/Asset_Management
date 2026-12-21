import type { OutboundPolicy } from '../outbound/index.js';
import type { EmailAccount, ServiceSettings } from '../service-settings/index.js';
import { ConsoleSmtpTransport } from './console-smtp.js';
import type { MailTransport, OutgoingMail } from './transport.js';

/**
 * The mail transport of every process (ED-101): each mail goes through the account in force WHEN IT IS SENT, the one
 * switched on in the operator console or else the server's own (`SMTP_URL`, `MAIL_FROM`), so mail already in the queue
 * follows a change. The logo in force is added here, for every mail alike.
 *
 * The console's account that cannot be read is an error, never a reason to use the server's: the job is retried.
 */
export class ServiceMailTransport implements MailTransport {
  private console: { fingerprint: string; transport: MailTransport } | null = null;

  constructor(
    private readonly settings: Pick<ServiceSettings, 'emailAccount' | 'emailFromConsole' | 'logo'>,
    private readonly server: MailTransport,
    private readonly policy: OutboundPolicy,
    private readonly open: (account: EmailAccount, policy: OutboundPolicy) => MailTransport = (
      account,
      policy,
    ) => new ConsoleSmtpTransport(account, policy),
  ) {}

  private async current(): Promise<MailTransport> {
    const account = await this.settings.emailAccount();
    if (account !== 'server' && this.console?.fingerprint === account.fingerprint) {
      return this.console.transport;
    }
    // the account changed: mails being handed over on the old connections finish, then they close
    this.console?.transport.close();
    this.console =
      account === 'server'
        ? null
        : { fingerprint: account.fingerprint, transport: this.open(account, this.policy) };
    return this.console?.transport ?? this.server;
  }

  async deliver(mail: OutgoingMail): Promise<{ messageId: string }> {
    const transport = await this.current();
    const { logo } = this.settings;
    return transport.deliver(logo ? { ...mail, logo } : mail);
  }

  /** Absent (as the internal `/status` reads it: mail is off) when neither the console nor the server has an account. */
  get verify(): (() => Promise<void>) | undefined {
    if (!this.settings.emailFromConsole && !this.server.verify) return undefined;
    return async () => {
      await (await this.current()).verify?.();
    };
  }

  close(): void {
    this.console?.transport.close();
    this.server.close();
  }
}
