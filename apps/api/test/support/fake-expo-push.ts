import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake of Expo's push service for the push e2e tests (M6-MOBL-03, ED-95). Its answers are the RECORDED SHAPES
 * of docs.expo.dev/push-notifications/sending-notifications: `POST /--/api/v2/push/send` takes an array of up to 100
 * messages and answers `{ data: [ticket, ...] }` in the same order (a ticket is `{ status: 'ok', id }` or
 * `{ status: 'error', message, details: { error: 'DeviceNotRegistered' } }`); `POST /--/api/v2/push/getReceipts` takes
 * `{ ids }` and answers `{ data: { <id>: { status: 'ok' } | { status: 'error', message, details } } }`. With an
 * access token set, a request without `Authorization: Bearer <it>` is answered 401 like Expo's enhanced security.
 *
 * The tests drive Expo's side: `gone(token)` (the app was uninstalled: tickets and receipts say DeviceNotRegistered),
 * `failNext` (the next N requests answer a status: 5xx or 429 are retried, other 4xx refused). Tokens are made with
 * {@link FakeExpoPush.newToken} at run time: no realistic-looking token is in the repository. Never calls Expo.
 */

type Obj = Record<string, unknown>;

export interface RecordedPush {
  to: string;
  title?: string;
  body?: string;
  data?: Obj;
  channelId?: string;
  sound?: unknown;
  priority?: string;
}

export class FakeExpoPush {
  /** The access token Expo would require (enhanced security); `null`: none required. */
  accessToken: string | null = null;
  /** Every request: path, the Authorization header and the body. */
  readonly requests: Array<{ path: string; authorization: string | undefined; body: unknown }> = [];
  /** Every message accepted with a ticket, in order. */
  readonly delivered: RecordedPush[] = [];
  /** Ticket id -> the token it was for. */
  readonly tickets = new Map<string, string>();
  /** Tokens of uninstalled apps. */
  readonly goneTokens = new Set<string>();
  /** Tokens whose receipt will say DeviceNotRegistered (the ticket was ok; Expo learned it later). */
  readonly goneLater = new Set<string>();
  /** The next N requests answer this status. */
  failNext: { status: number; count: number } | null = null;
  private server: Server | null = null;
  port = 0;

  /** A push token in Expo's format, random per call. */
  static newToken(): string {
    return `ExponentPushToken[${randomBytes(16).toString('base64url')}]`;
  }

  /** The base URL the API is configured with (`EXPO_PUSH_API_URL`). */
  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/--/api/v2/push`;
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server!.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  reset(): void {
    this.requests.length = 0;
    this.delivered.length = 0;
    this.tickets.clear();
    this.goneTokens.clear();
    this.goneLater.clear();
    this.failNext = null;
  }

  /** The app with this token was uninstalled: the next tickets for it are DeviceNotRegistered. */
  gone(token: string): void {
    this.goneTokens.add(token);
  }

  /** Requests to `/send` (each is one batch). */
  sendRequests(): Array<RecordedPush[]> {
    return this.requests
      .filter((r) => r.path.endsWith('/send'))
      .map((r) => r.body as RecordedPush[]);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: unknown = null;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    } catch {
      return this.reply(res, 400, {
        errors: [{ code: 'VALIDATION_ERROR', message: 'invalid JSON' }],
      });
    }
    const path = (req.url ?? '').split('?')[0]!;
    this.requests.push({ path, authorization: req.headers.authorization, body });

    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      const status = this.failNext.status;
      if (this.failNext.count === 0) this.failNext = null;
      return this.reply(res, status, {
        errors: [{ code: 'INTERNAL_SERVER_ERROR', message: 'fake failure' }],
      });
    }
    if (this.accessToken && req.headers.authorization !== `Bearer ${this.accessToken}`) {
      return this.reply(res, 401, {
        errors: [{ code: 'UNAUTHORIZED', message: 'The bearer token is invalid.' }],
      });
    }
    if (req.method !== 'POST') return this.reply(res, 405, { errors: [] });

    if (path === '/--/api/v2/push/send') {
      const messages = Array.isArray(body) ? (body as RecordedPush[]) : [body as RecordedPush];
      if (messages.length > 100) {
        return this.reply(res, 400, {
          errors: [{ code: 'PUSH_TOO_MANY_NOTIFICATIONS', message: 'More than 100 notifications' }],
        });
      }
      const data = messages.map((m) => {
        if (this.goneTokens.has(m.to)) {
          return {
            status: 'error',
            message: `"${m.to}" is not a registered push notification recipient`,
            details: { error: 'DeviceNotRegistered', expoPushToken: m.to },
          };
        }
        const id = randomBytes(16)
          .toString('hex')
          .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
        this.tickets.set(id, m.to);
        this.delivered.push(m);
        return { status: 'ok', id };
      });
      return this.reply(res, 200, { data });
    }
    if (path === '/--/api/v2/push/getReceipts') {
      const ids = ((body as { ids?: unknown })?.ids ?? []) as string[];
      const data: Record<string, Obj> = {};
      for (const id of ids) {
        const token = this.tickets.get(id);
        if (!token) continue; // Expo forgets receipts after a day: unknown ids are simply missing
        data[id] =
          this.goneLater.has(token) || this.goneTokens.has(token)
            ? {
                status: 'error',
                message: `"${token}" is not a registered push notification recipient`,
                details: { error: 'DeviceNotRegistered' },
              }
            : { status: 'ok' };
      }
      return this.reply(res, 200, { data });
    }
    return this.reply(res, 404, { errors: [{ code: 'NOT_FOUND', message: path }] });
  }

  private reply(res: ServerResponse, status: number, body: Obj): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }
}
