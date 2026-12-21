import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

/**
 * A mail server for the tests of the operator console's mail account (ED-101): TLS from the first byte or STARTTLS,
 * with a certificate made when the test starts (Mailpit speaks neither, and no key is committed). It takes one user
 * name and password, keeps every message it was given, and can be told to misbehave.
 */
export interface FakeSmtpOptions {
  security: 'tls' | 'starttls';
  username: string;
  password: string;
  /** Do not offer STARTTLS (a server, or somebody on the way, that would leave the password in the clear). */
  withoutStarttls?: boolean;
  /** Repeat what was sent in the refusal of a wrong password, as some servers do. */
  echoCredentials?: boolean;
}

export class FakeSmtp {
  readonly messages: Array<{ from: string; to: string[]; data: string }> = [];
  /** Every line a client sent before the connection was encrypted. */
  readonly inTheClear: string[] = [];
  connections = 0;
  port = 0;
  readonly certificate: string;
  private readonly server: net.Server;
  private readonly sockets = new Set<net.Socket>();

  constructor(private readonly options: FakeSmtpOptions) {
    const { key, cert } = selfSigned('localhost');
    this.certificate = cert;
    const context = tls.createSecureContext({ key, cert });
    const secure = (socket: net.Socket): tls.TLSSocket => {
      const s = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
      s.on('error', () => socket.destroy());
      return s;
    };
    this.server = net.createServer((socket) => {
      this.connections += 1;
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => undefined);
      if (options.security === 'tls') this.talk(secure(socket), null, true);
      else this.talk(socket, () => secure(socket), true);
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private talk(socket: net.Socket, upgrade: (() => tls.TLSSocket) | null, greet: boolean): void {
    let buffer = '';
    let signedIn = false;
    let message: { from: string; to: string[]; data: string } | null = null;
    let inData = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    if (greet) say('220 fake.test ESMTP');
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          inData = false;
          message!.data = line;
          this.messages.push(message!);
          message = null;
          say('250 2.0.0 taken');
          continue;
        }
        if (upgrade) this.inTheClear.push(line);
        const verb = line.split(/[ :]/)[0]!.toUpperCase();
        if (verb === 'EHLO') {
          if (upgrade) {
            say('250-fake.test');
            say(this.options.withoutStarttls ? '250 AUTH PLAIN' : '250 STARTTLS');
          } else {
            say('250-fake.test');
            say('250 AUTH PLAIN');
          }
        } else if (verb === 'STARTTLS' && upgrade && !this.options.withoutStarttls) {
          say('220 go ahead');
          socket.off('data', onData);
          this.talk(upgrade(), null, false);
          return;
        } else if (verb === 'STARTTLS') {
          say('502 5.5.1 not here');
        } else if (verb === 'AUTH') {
          const given = line.split(' ')[2] ?? '';
          const [, user, pass] = Buffer.from(given, 'base64').toString('utf8').split('\0');
          signedIn = user === this.options.username && pass === this.options.password;
          say(
            signedIn
              ? '235 2.7.0 welcome'
              : `535 5.7.8 wrong credentials${this.options.echoCredentials ? ` ${given} ${pass}` : ''}`,
          );
        } else if (verb === 'MAIL') {
          if (!signedIn) say('530 5.7.0 sign in first');
          else {
            message = { from: /<(.*?)>/.exec(line)?.[1] ?? '', to: [], data: '' };
            say('250 ok');
          }
        } else if (verb === 'RCPT') {
          message?.to.push(/<(.*?)>/.exec(line)?.[1] ?? '');
          say('250 ok');
        } else if (verb === 'DATA') {
          inData = true;
          say('354 go on');
        } else if (verb === 'QUIT') {
          say('221 bye');
          socket.end();
          return;
        } else say('250 ok');
      }
    };
    socket.on('data', onData);
  }
}

/** Trusts the server's certificate in this process, on top of the certificates it trusts already. */
export function trust(certificate: string): () => void {
  const before = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...before, certificate]);
  return () => tls.setDefaultCACertificates(before);
}

// ---- a self-signed certificate, written by hand (ASN.1 DER): node can make keys but no certificates

const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const seq = (...parts: Uint8Array[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const utcTime = (at: Date) =>
  der(0x17, Buffer.from(`${at.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`, 'ascii'));
const pem = (label: string, bytes: Buffer) =>
  `-----BEGIN ${label}-----\n${bytes
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END ${label}-----\n`;

function selfSigned(host: string): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecdsaSha256 = seq(oid('2a8648ce3d040302'));
  const name = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(host)))));
  const extension = (id: string, value: Buffer) => seq(oid(id), der(0x04, value));
  const serial = randomBytes(8);
  serial[0] = (serial[0]! & 0x7f) | 0x01;
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    ecdsaSha256,
    name,
    seq(utcTime(new Date(Date.now() - 3_600_000)), utcTime(new Date(Date.now() + 86_400_000))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(
      0xa3,
      seq(
        extension('551d13', seq(der(0x01, Buffer.from([255])))),
        extension('551d11', seq(der(0x82, Buffer.from(host)))),
      ),
    ),
  );
  const signature = der(0x03, Buffer.from([0]), sign('sha256', tbs, privateKey));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: pem('CERTIFICATE', seq(tbs, ecdsaSha256, signature)),
  };
}
