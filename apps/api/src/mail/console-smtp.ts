import { connect, isIP, type LookupFunction, type Socket } from 'node:net';
import { createTransport, type Transporter } from 'nodemailer';
import { guardedLookup, type OutboundPolicy } from '../outbound/index.js';
import type { EmailAccount } from '../service-settings/index.js';
import { type MailTransport, messageOptions, type OutgoingMail } from './transport.js';

const CONNECT_MS = 10_000;

/**
 * SMTP with the account of the operator console (ED-101). Two things differ from the server's own `SMTP_URL`:
 *
 *  - the address is checked when the socket CONNECTS (`guardedLookup`), not only when the account was saved: a name
 *    that later points into the server's own network is refused (`OUTBOUND_PRIVATE_ALLOWLIST` excepts a relay that
 *    really is there);
 *  - the connection is always encrypted before the password is sent, and the certificate is checked: with STARTTLS a
 *    server that does not offer the upgrade is refused instead of used in the clear.
 */
export class ConsoleSmtpTransport implements MailTransport {
  private readonly transporter: Transporter;

  constructor(
    private readonly account: EmailAccount,
    policy: OutboundPolicy,
  ) {
    this.transporter = createTransport({
      pool: true,
      maxConnections: 2,
      host: account.host,
      port: account.port,
      secure: account.security === 'tls',
      requireTLS: account.security === 'starttls',
      ...(account.username
        ? { auth: { user: account.username, pass: account.password ?? '' } }
        : {}),
      connectionTimeout: CONNECT_MS,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      getSocket: (
        _options: unknown,
        callback: (err: Error | null, socket?: { connection: Socket }) => void,
      ) => {
        guardedConnect(account.host, account.port, policy).then(
          (connection) => callback(null, { connection }),
          (err: Error) => callback(err),
        );
      },
    });
  }

  async deliver(mail: OutgoingMail): Promise<{ messageId: string }> {
    const { from_name: name, from_email: address } = this.account;
    const info = await this.transporter
      .sendMail(messageOptions(mail, { name, address }))
      .catch((err: unknown) => {
        // what the server answered may repeat the credentials: a job's error is stored and logged
        throw new SmtpDeliveryError(
          redact(rawMessage(err), this.account),
          describeSmtpError(err, this.account),
        );
      });
    return { messageId: info.messageId };
  }

  async verify(): Promise<void> {
    await this.transporter.verify().catch((err: unknown) => {
      throw new Error(describeSmtpError(err, this.account));
    });
  }

  close(): void {
    this.transporter.close();
  }
}

/** A mail the console's account could not send: `message` for the log, `plain` for the operator; no password in either. */
export class SmtpDeliveryError extends Error {
  constructor(
    message: string,
    readonly plain: string,
  ) {
    super(message);
    this.name = 'SmtpDeliveryError';
  }
}

class BlockedAddressError extends Error {
  readonly code = 'EBLOCKED';
}

/** Whether the operator may name this host at all: a literal address is checked here, a name when it is resolved. */
export function hostRefused(host: string, port: number, policy: OutboundPolicy): boolean {
  return isIP(host) !== 0 && !hostListed(host, port, policy) && !policy.addressAllowed(host);
}

const hostListed = (host: string, port: number, policy: OutboundPolicy): boolean =>
  policy.hostAllowed(new URL(`smtp://${isIP(host) === 6 ? `[${host}]` : host}:${port}`));

/** A TCP connection to a host the outbound policy allows; every address it resolves to is checked. */
export function guardedConnect(
  host: string,
  port: number,
  policy: OutboundPolicy,
  lookup: LookupFunction = guardedLookup(policy),
): Promise<Socket> {
  if (hostRefused(host, port, policy)) {
    return Promise.reject(new BlockedAddressError(`blocked address ${host}`));
  }
  return new Promise((resolve, reject) => {
    const socket = connect({
      host,
      port,
      ...(hostListed(host, port, policy) ? {} : { lookup }),
    });
    const fail = (err: Error) => {
      clearTimeout(timer);
      socket.destroy();
      reject(err);
    };
    const timer = setTimeout(
      () => fail(Object.assign(new Error('connection timed out'), { code: 'ETIMEDOUT' })),
      CONNECT_MS,
    );
    socket.once('error', fail);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.removeListener('error', fail);
      resolve(socket);
    });
  });
}

const codeOf = (err: unknown): string => String((err as { code?: unknown } | null)?.code ?? '');
const rawMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The text without the account's password, in any form SMTP sends it. */
function redact(text: string, account: Pick<EmailAccount, 'username' | 'password'>): string {
  const { username, password } = account;
  let out = text.replace(/\s+/g, ' ').trim();
  if (password) {
    const base64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
    for (const form of [
      password,
      base64(password),
      base64(`\0${username ?? ''}\0${password}`),
      base64(`${username ?? ''}\0${username ?? ''}\0${password}`),
    ]) {
      out = out.split(form).join('[hidden]');
    }
  }
  return out.slice(0, 300);
}

/** Why a test email was not sent, in plain words, with the mail server's own answer when it gave one. */
export function describeSmtpError(
  err: unknown,
  account: Pick<EmailAccount, 'host' | 'port' | 'security' | 'username' | 'password'>,
): string {
  const code = codeOf(err);
  const text = rawMessage(err);
  const response = (err as { response?: unknown } | null)?.response;
  const at = `${account.host}:${account.port}`;
  const answered =
    typeof response === 'string' && response ? ` The mail server answered: ${response}` : '';
  const certificate =
    /certificate|self.signed|altnames|unable to (verify|get)/i.test(text) || /CERT/.test(code);
  const said = ((): string => {
    if (code === 'EBLOCKED' || /blocked address/.test(text)) {
      return `${account.host} is on a private or reserved network. This server will not connect to it.`;
    }
    if (code === 'EAUTH' || code === 'ENOAUTH') {
      return `The mail server did not accept the user name or the password.${answered}`;
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EDNS') {
      return `No server was found with the name ${account.host}. Check the host.`;
    }
    if (code === 'ECONNREFUSED') return `${at} refused the connection. Check the host and port.`;
    if (certificate) {
      return `The certificate of ${account.host} could not be trusted: ${text.split(';')[0]}.`;
    }
    if (code === 'EREQUIRETLS' || /STARTTLS/i.test(text)) {
      return `${at} did not switch to an encrypted connection (STARTTLS). Try TLS instead, usually on port 465.`;
    }
    if (code === 'ETLS' || /wrong version number|SSL|TLS/i.test(text)) {
      return `No encrypted connection could be made to ${at}. Check that the security and the port belong together: TLS is usually port 465, STARTTLS port 587.`;
    }
    if (code === 'ETIMEDOUT' || /time[d]? ?out/i.test(text)) {
      return `${at} did not answer in time. Check the host and port. If they are right, the hosting provider may be blocking outgoing mail.`;
    }
    if (code === 'EENVELOPE') {
      return `The mail server did not accept the sender or the recipient address.${answered}`;
    }
    if (code === 'ECONNECTION' || code === 'ESOCKET' || code === 'ECONNRESET') {
      return `The connection to ${at} was lost. Check the port and the security.`;
    }
    return `The mail server did not take the email.${answered || ` ${text}`}`;
  })();
  return redact(said, account);
}
