import { createTransport, type Transporter } from 'nodemailer';
import type { SendMailOptions } from 'nodemailer';
import { LOGO_SLOT, type RenderedEmail } from './templates.js';

/** The delivery edge. SMTP today (Mailpit in dev, the customer relay self-hosted); SES in Cloud (M6). */
export interface MailTransport {
  deliver(mail: OutgoingMail): Promise<{ messageId: string }>;
  close(): void;
  /** Connects and greets the relay without sending (the internal `/status`, AUDIT B.117). Absent = not checkable. */
  verify?(): Promise<void>;
}

export interface OutgoingMail extends Pick<RenderedEmail, 'subject' | 'text' | 'html'> {
  /** The server's sender (`MAIL_FROM`); an account of the operator console sends as its own (ED-101). */
  from: string;
  to: string;
  /** Correlation, e.g. the mail row id: lets an operator find the message in relay logs. */
  reference?: string;
  /** The product's logo (PNG), shown above the text of the HTML part (ED-101). */
  logo?: { bytes: Uint8Array; width: number; height: number };
}

const LOGO_CID = 'logo@axemtra';
/** The logo's largest size in a mail, in CSS pixels. */
const LOGO_WIDTH = 200;
const LOGO_HEIGHT = 48;

/**
 * The message as nodemailer takes it. The logo travels INSIDE the mail (an inline part the HTML names by its content
 * id): the common mail clients show it without asking to load remote pictures, and it stays after the logo changes.
 * Its size is given as attributes because Outlook ignores CSS sizes. The plain-text part never changes.
 */
export function messageOptions(mail: OutgoingMail, from: SendMailOptions['from']): SendMailOptions {
  const { logo } = mail;
  const scale = logo ? Math.min(1, LOGO_WIDTH / logo.width, LOGO_HEIGHT / logo.height) : 1;
  const image = logo
    ? `<p style="margin:0 0 24px"><img src="cid:${LOGO_CID}" alt="Axemtra" width="${Math.max(1, Math.round(logo.width * scale))}" height="${Math.max(1, Math.round(logo.height * scale))}" style="display:block;border:0"></p>`
    : '';
  return {
    from,
    to: mail.to,
    // Header injection guard: a subject is one line.
    subject: mail.subject.replace(/[\r\n]+/g, ' '),
    text: mail.text,
    html: mail.html.replace(LOGO_SLOT, () => image),
    headers: {
      'Auto-Submitted': 'auto-generated',
      ...(mail.reference ? { 'X-Entity-Ref-ID': mail.reference } : {}),
    },
    ...(logo
      ? {
          attachments: [
            {
              filename: 'logo.png',
              content: Buffer.from(logo.bytes),
              contentType: 'image/png',
              contentDisposition: 'inline' as const,
              cid: LOGO_CID,
            },
          ],
        }
      : {}),
  };
}

/** SMTP adapter over nodemailer. `url` is `smtp://host:port` or `smtps://user:pass@host:465`. */
export class SmtpMailTransport implements MailTransport {
  private readonly transporter: Transporter;

  constructor(url: string) {
    this.transporter = createTransport({
      url,
      pool: true,
      maxConnections: 2,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async deliver(mail: OutgoingMail): Promise<{ messageId: string }> {
    const info = await this.transporter.sendMail(messageOptions(mail, mail.from));
    return { messageId: info.messageId };
  }

  async verify(): Promise<void> {
    await this.transporter.verify();
  }

  close(): void {
    this.transporter.close();
  }
}

/** Used when no SMTP_URL is configured: failing loudly beats silently dropping a password reset. */
export class UnconfiguredMailTransport implements MailTransport {
  async deliver(): Promise<{ messageId: string }> {
    throw new Error('SMTP_URL is not configured: cannot send mail');
  }
  close(): void {}
}
