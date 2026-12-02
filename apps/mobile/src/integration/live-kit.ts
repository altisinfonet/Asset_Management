/**
 * Shared by the live tests of the retry queue (0.3.3 custody, 0.3.4 loans, repairs, quick-create):
 * the chaos proxy between the "phone" and the API, a phone's sign-in with either fetch variant, the
 * phone's presigned PUT made with Node, a queue file that can die like an app, the app's queue over a
 * phone, and a tiny PNG.
 */
import { readFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { deflateSync } from 'node:zlib';
import { createTypedClient, type TypedClient } from '@assettracker/api-client';
import { type ActionDone, sendAction } from '../lib/actions';
import { AuthClient, AuthError, NetworkError } from '../lib/auth-client';
import { type FileUploader, uploadPhoto } from '../lib/custody-api';
import { Outbox, type OutboxStorage } from '../lib/outbox';
import { createPkcePair } from '../lib/pkce';
import { checkServer } from '../lib/server';
import { TokenStore } from '../lib/storage';
import {
  type FetchVariant,
  fetchFor,
  memoryStore,
  OWNER_TOTP,
  PASSWORD,
  totp,
} from './live-helpers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);

// ------------------------------------------------------------------------------- chaos proxy

export type Mode =
  /** Forward everything. */
  | 'pass'
  /** Refuse to connect upstream: the phone is offline (nothing reaches the API). */
  | 'down'
  /** Forward a matching request, let the API answer, then kill the phone's connection. */
  | 'drop'
  /** Forward a matching request, let the API answer, keep the phone waiting until released. */
  | 'hold';

/**
 * An HTTP proxy between the "phone" and the API. A matching request in `drop` or `hold` mode reaches
 * the API and is fully answered there (the API committed it); the phone never gets that answer.
 */
export class ChaosProxy {
  mode: Mode = 'pass';
  match: (method: string, path: string) => boolean = () => true;
  /** Matching requests the API answered while the phone did not get the answer. */
  swallowed: Array<{ path: string; status: number; replayed: boolean }> = [];
  private held: Array<() => void> = [];
  private server: Server | null = null;

  constructor(
    private readonly upstream: string,
    readonly port: number,
  ) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  start(): Promise<void> {
    const up = new URL(this.upstream);
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const matching = this.match(req.method ?? 'GET', (req.url ?? '').split('?')[0]!);
        if (this.mode === 'down' && matching) {
          req.socket.destroy();
          return;
        }
        const out = httpRequest(
          {
            hostname: up.hostname,
            port: up.port,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, host: up.host },
          },
          (answer: IncomingMessage) => {
            const body: Buffer[] = [];
            answer.on('data', (c: Buffer) => body.push(c));
            answer.on('end', () => {
              if (matching && (this.mode === 'drop' || this.mode === 'hold')) {
                this.swallowed.push({
                  path: req.url ?? '',
                  status: answer.statusCode ?? 0,
                  replayed: answer.headers['idempotent-replayed'] === 'true',
                });
                if (this.mode === 'drop') req.socket.destroy();
                else this.held.push(() => req.socket.destroy());
                return;
              }
              res.writeHead(answer.statusCode ?? 502, answer.headers);
              res.end(Buffer.concat(body));
            });
          },
        );
        out.on('error', () => req.socket.destroy());
        out.end(Buffer.concat(chunks));
      });
    });
    return new Promise((resolve) => this.server!.listen(this.port, '127.0.0.1', resolve));
  }

  /** Kills the connections a `hold` kept open. */
  release(): void {
    for (const kill of this.held.splice(0)) kill();
  }

  async stop(): Promise<void> {
    this.release();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve());
  }
}

// ------------------------------------------------------------------------------- phones

export async function signIn(
  email: string,
  variant: FetchVariant,
  base: string,
  password = PASSWORD,
  /** A second phone of the same person needs its own device (a sign-in on a device ends its last one). */
  device = 'main',
  /** Which test file signs in (each has its own devices). */
  tag = 'cust',
): Promise<{ auth: AuthClient; api: TypedClient; tokens: TokenStore }> {
  const fetchFn = fetchFor(variant);
  const check = await checkServer(base, { allowHttp: true, appVersion: '0.3.4', fetch: fetchFn });
  if (!check.ok) throw new Error(`server check failed: ${check.reason}`);
  const tokens = new TokenStore(memoryStore());
  const auth = new AuthClient({
    server: {
      url: check.url,
      clientId: check.capabilities.mobile.client_id,
      redirectUri: check.capabilities.mobile.redirect_uris[0]!,
    },
    tokens,
    device: {
      id: `it-${tag}-${email.replace(/[^A-Za-z0-9.-]/g, '.')}-${device}-${variant}-${run}`,
      name: `Test phone ${tag} ${device} ${variant}`,
      platform: 'android',
    },
    createPkce: createPkcePair,
    fetch: fetchFn,
  });
  for (let attempt = 0; attempt < 10 && !(await auth.isSignedIn()); attempt++) {
    const first = await auth.signIn(email, password);
    if (first.status === 'signed-in') break;
    if (first.status !== 'mfa') throw new Error(`unexpected sign-in step ${first.status}`);
    try {
      await auth.verifySecondFactor(first.challengeId, 'totp', totp(OWNER_TOTP, 1));
    } catch (err) {
      if (!(err instanceof AuthError) || err.code !== 'mfa-invalid-code') throw err;
      await sleep(31_000 - (Date.now() % 30_000) + Math.floor(Math.random() * 3000));
    }
  }
  if (!(await auth.isSignedIn())) throw new Error(`${email} could not sign in`);
  const api = createTypedClient({ baseUrl: check.url, fetch: auth.authorizedFetch });
  return { auth, api, tokens };
}

/** The phone's presigned PUT, made with Node: method, the API's headers, the file's bytes. */
export const nodeUploader: FileUploader = async (req, onProgress) => {
  const bytes = await readFile(req.fileUri);
  let res: Response;
  try {
    res = await fetch(req.url, { method: req.method, headers: req.headers, body: bytes });
  } catch {
    throw new NetworkError();
  }
  await res.arrayBuffer();
  if (res.ok) onProgress?.(1);
  return { status: res.status };
};

/** A queue file kept in memory that can die like an app (writes after `kill()` are lost). */
export function queueFile(initial: string | null = null) {
  let text = initial;
  let dead = false;
  const storage: OutboxStorage & { text: () => string | null; kill: () => void } = {
    text: () => text,
    kill: () => {
      dead = true;
    },
    read: async () => text,
    write: async (t) => {
      if (!dead) text = t;
    },
    clear: async () => {
      if (!dead) text = null;
    },
  };
  return storage;
}

/** The app's queue over this phone, as OutboxProvider builds it (and the replays it saw). */
export async function queueFor(
  phone: { api: TypedClient; auth: AuthClient },
  storage = queueFile(),
) {
  const answers: ActionDone[] = [];
  const box = await Outbox.open({
    storage,
    owner: `it ${await phone.auth.sessionId()}`,
    send: async (e) => {
      // The provider's sender (custody kinds go to `sendCustody`).
      const done = await sendAction(phone.api, e, { timeoutMs: 15_000 });
      answers.push(done);
      return done;
    },
    upload: async (e, photo, onProgress) => ({
      id: (await uploadPhoto(phone.api, nodeUploader, e.assetId, photo, onProgress)).id,
    }),
    removeFile: async () => undefined,
    removeAllFiles: async () => undefined,
    newKey: () => crypto.randomUUID(),
  });
  // As the provider: a sign-in ended by the server wipes the queue with the tokens.
  phone.auth.onSignedOut(() => void box.wipe());
  return { box, storage, answers };
}

export function tinyPng(): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
