import {
  OutboundError,
  type OutboundPolicy,
  type OutboundResponse,
  outboundRequest,
  parseOutboundUrl,
} from '../../outbound/index.js';

/**
 * The Snipe-IT REST API client (M5-SNIPE-01, ED-71). Written from Snipe-IT's PUBLIC API documentation only; no
 * Snipe-IT code is copied (AGPL-3.0). `Authorization: Bearer <token>`, `Accept: application/json`; lists are paged
 * with `limit` / `offset` and answer `{ total, rows }`; a valid request for something missing answers HTTP 200 with
 * `{ status: "error", messages }`. Every request goes through the SSRF-safe outbound client, respects the request
 * budget of the connection (`ratePerMinute`, spaced evenly) and stops on 429 with the wait the source asked for.
 */

export type SnipeErrorKind =
  | 'invalid-url'
  | 'blocked-address'
  | 'dns'
  | 'tls'
  | 'timeout'
  | 'network'
  | 'too-large'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'not-snipeit'
  | 'throttled'
  | 'server';

/** Kinds a later attempt may get past (the run waits and tries again). */
export const TRANSIENT_KINDS: ReadonlySet<SnipeErrorKind> = new Set([
  'timeout',
  'network',
  'dns',
  'server',
  'throttled',
]);

export class SnipeItError extends Error {
  constructor(
    readonly kind: SnipeErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

export interface SnipeItClientOptions {
  baseUrl: string;
  token: string;
  ratePerMinute: number;
  pageSize: number;
  policy: OutboundPolicy;
  timeoutMs: number;
  /** No request before this instant (the back-off of an earlier step). */
  notBefore?: Date | null;
  /** Injected in tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface SnipePage {
  total: number;
  rows: Array<Record<string, unknown>>;
}

/**
 * The largest JSON answer read from the source (security review 2026-12-16: 64 MiB of JSON parsed to about a
 * gigabyte of heap). A Snipe-IT page holds at most 500 objects (its MAX_RESULTS); 8 MiB is about 16 KiB an object, far
 * more than a real asset, licence or activity entry.
 */
export const JSON_MAX_BYTES = 8 * 1024 * 1024;
const USER_AGENT = 'AssetTracker-SnipeIT-Importer/1';

/**
 * The address a user typed, normalised: `https://snipe.example.com/`, `.../api/v1` and `.../api/v1/` all become
 * `https://snipe.example.com`. Throws `SnipeItError('invalid-url')`.
 */
export function normaliseBaseUrl(text: string): string {
  let url: URL;
  try {
    url = parseOutboundUrl(text.trim());
  } catch (err) {
    throw new SnipeItError(
      'invalid-url',
      err instanceof OutboundError ? err.message : 'This is not a valid address.',
    );
  }
  url.hash = '';
  url.search = '';
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** The crosswalk key of a source instance: host (and port) and path, lower case, without the scheme. */
export function sourceKeyOf(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.host}${url.pathname.replace(/\/+$/, '')}`.toLowerCase().slice(0, 300);
}

export class SnipeItClient {
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  /** Requests sent by this client (the run's counter). */
  requests = 0;

  constructor(private readonly opts: SnipeItClientOptions) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? Date.now;
  }

  get pageSize(): number {
    return this.opts.pageSize;
  }

  /** Milliseconds between two requests at the connection's rate. */
  get intervalMs(): number {
    return Math.ceil(60_000 / Math.max(1, this.opts.ratePerMinute));
  }

  /** How long the next request has to wait (0 = now). */
  waitMs(): number {
    const notBefore = this.opts.notBefore ? this.opts.notBefore.getTime() : 0;
    return Math.max(0, notBefore - this.now(), this.lastRequestAt + this.intervalMs - this.now());
  }

  private async pace(): Promise<void> {
    const wait = this.waitMs();
    if (wait > 0) await this.sleep(wait);
    this.lastRequestAt = this.now();
  }

  private url(path: string, query: Record<string, string | number | undefined> = {}): URL {
    const url = new URL(`${normaliseBaseUrl(this.opts.baseUrl)}/api/v1${path}`);
    for (const [k, v] of Object.entries(query))
      if (v !== undefined) url.searchParams.set(k, String(v));
    return url;
  }

  private async send(url: URL, maxBytes: number, accept: string): Promise<OutboundResponse> {
    await this.pace();
    this.requests++;
    try {
      return await outboundRequest(this.opts.policy, url, {
        timeoutMs: this.opts.timeoutMs,
        maxBytes,
        headers: {
          authorization: `Bearer ${this.opts.token}`,
          accept,
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
        },
      });
    } catch (err) {
      if (err instanceof OutboundError) throw new SnipeItError(err.kind, err.message);
      throw err;
    }
  }

  /** Maps a non-2xx answer (or a 2xx `{status: "error"}`) to a SnipeItError. */
  private check(res: OutboundResponse, what: string): void {
    const status = res.status;
    if (status === 429) {
      const header = res.headers['retry-after'];
      const raw = Array.isArray(header) ? header[0] : header;
      let seconds = raw !== undefined ? Number(raw) : NaN;
      if (!Number.isFinite(seconds) && raw) {
        const at = Date.parse(raw);
        if (!Number.isNaN(at)) seconds = Math.ceil((at - this.now()) / 1000);
      }
      throw new SnipeItError(
        'throttled',
        'Snipe-IT asked us to slow down (429).',
        429,
        Number.isFinite(seconds) ? Math.min(Math.max(1, Math.ceil(seconds)), 3600) : null,
      );
    }
    if (status === 401)
      throw new SnipeItError(
        'unauthorized',
        'Snipe-IT refused the API token (401). Create a new token in Snipe-IT (your profile, Manage API keys) and try again.',
        401,
      );
    if (status === 403)
      throw new SnipeItError(
        'forbidden',
        `The token is not allowed to read ${what} (403). Give its user the permission to view them in Snipe-IT.`,
        403,
      );
    if (status === 404)
      throw new SnipeItError(
        'not-found',
        `No Snipe-IT API at this address for ${what} (404). Check the address (the one you open Snipe-IT at).`,
        404,
      );
    if (status >= 300 && status < 400)
      throw new SnipeItError(
        'not-snipeit',
        'The address answered with a redirect (to a login page?). Use the exact address of Snipe-IT, with https if it uses it.',
        status,
      );
    if (status >= 500)
      throw new SnipeItError(
        'server',
        `Snipe-IT answered with a server error (${status}).`,
        status,
      );
    if (status < 200 || status >= 300)
      throw new SnipeItError(
        'not-snipeit',
        `Unexpected answer ${status} from the address.`,
        status,
      );
  }

  private parse(res: OutboundResponse): unknown {
    const type = String(res.headers['content-type'] ?? '');
    const text = res.body.toString('utf8');
    if (!/json/i.test(type) && !/^\s*[[{]/.test(text))
      throw new SnipeItError(
        'not-snipeit',
        'The address did not answer like the Snipe-IT API (no JSON). Check the address.',
        res.status,
      );
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new SnipeItError('not-snipeit', 'The answer was not valid JSON.', res.status);
    }
  }

  /** A JSON GET. */
  async get(
    path: string,
    query: Record<string, string | number | undefined> = {},
    what = 'this',
  ): Promise<unknown> {
    const res = await this.send(this.url(path, query), JSON_MAX_BYTES, 'application/json');
    this.check(res, what);
    const body = this.parse(res);
    if (body && typeof body === 'object' && (body as { status?: unknown }).status === 'error') {
      const messages =
        (body as { messages?: unknown; message?: unknown }).messages ??
        (body as { message?: unknown }).message;
      const text = typeof messages === 'string' ? messages : JSON.stringify(messages ?? '');
      if (/unauthenticated|unauthori[sz]ed/i.test(text))
        throw new SnipeItError('unauthorized', 'Snipe-IT refused the API token.', 401);
      if (/does not exist|not found/i.test(text))
        throw new SnipeItError('not-found', `Snipe-IT says: ${text.slice(0, 200)}`, 200);
      throw new SnipeItError(
        'server',
        `Snipe-IT answered with an error: ${text.slice(0, 200)}`,
        200,
      );
    }
    return body;
  }

  /** One page of a list endpoint. */
  async page(
    path: string,
    offset: number,
    what: string,
    extra: Record<string, string | number> = {},
  ): Promise<SnipePage> {
    const body = await this.get(path, { limit: this.opts.pageSize, offset, ...extra }, what);
    if (!body || typeof body !== 'object' || !Array.isArray((body as { rows?: unknown }).rows))
      throw new SnipeItError(
        'not-snipeit',
        'The address answered, but not like the Snipe-IT API (no "rows"). Check the address.',
      );
    const b = body as { total?: unknown; rows: unknown[] };
    // a source that answers more rows than asked for is cut to the page size (security review 2026-12-16)
    const rows = b.rows
      .slice(0, this.opts.pageSize)
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object');
    const total = typeof b.total === 'number' ? b.total : Number(b.total ?? rows.length);
    return { total: Number.isFinite(total) ? total : rows.length, rows };
  }

  /** A file download (`/hardware/{id}/files/{file_id}`), at most `maxBytes`. */
  async download(path: string, maxBytes: number): Promise<{ body: Buffer; contentType: string }> {
    const res = await this.send(this.url(path), maxBytes, '*/*');
    this.check(res, 'the file');
    const type = String(res.headers['content-type'] ?? 'application/octet-stream')
      .split(';')[0]!
      .trim();
    return { body: res.body, contentType: type };
  }

  /** Connection test: one asset. */
  async test(): Promise<{ assetsTotal: number }> {
    const page = await this.get('/hardware', { limit: 1, offset: 0 }, 'assets');
    if (!page || typeof page !== 'object' || !('rows' in page) || !('total' in page))
      throw new SnipeItError(
        'not-snipeit',
        'The address answered, but not like the Snipe-IT API. Check the address (the one you open Snipe-IT at).',
      );
    const total = Number((page as { total: unknown }).total);
    return { assetsTotal: Number.isFinite(total) ? total : 0 };
  }
}
