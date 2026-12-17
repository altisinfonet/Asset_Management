/**
 * Error tracking (M6-MON-01): a small, dependency-free client of the Sentry event protocol (the envelope endpoint),
 * which GlitchTip accepts. Shared by the api roles (Node), the web (browsers) and the phone app (Hermes).
 *
 * Why not the official SDKs: `@sentry/node` installs its own OpenTelemetry provider next to ours, the React Native
 * SDK is a native module Expo Go does not carry, and every SDK sends request data we would have to strip again.
 *
 * OFF unless a DSN is given: every call is then a no-op. NEVER personal data: no user, no IP, no request body,
 * headers, cookies or query strings; every string that leaves (message, stack frames, tags) goes through
 * `scrubText`, and URL tags lose their query and fragment. Never throws; network failures are swallowed.
 */

export interface ParsedDsn {
  /** `https://host[:port]` */
  origin: string;
  /** Path before the project id, without a trailing slash (`''` for most DSNs). */
  path: string;
  publicKey: string;
  projectId: string;
}

/** `https://<key>@<host>[/<path>]/<projectId>`, or null when it is not a usable DSN. */
export function parseDsn(dsn: string | undefined | null): ParsedDsn | null {
  const raw = (dsn ?? '').trim();
  if (!raw) return null;
  const m =
    /^(https?):\/\/([^:@/\s]+)(?::[^@/\s]*)?@([^/\s?#]+)((?:\/[^/\s?#]+)*)\/([^/\s?#]+)\/?$/.exec(
      raw,
    );
  if (!m) return null;
  const [, scheme, publicKey, host, path, projectId] = m;
  if (!/^[A-Za-z0-9_-]+$/.test(projectId!)) return null;
  return {
    origin: `${scheme}://${host}`,
    path: path ?? '',
    publicKey: publicKey!,
    projectId: projectId!,
  };
}

/** The URL events are posted to. */
export function envelopeUrl(dsn: ParsedDsn): string {
  return `${dsn.origin}${dsn.path}/api/${dsn.projectId}/envelope/?sentry_key=${encodeURIComponent(
    dsn.publicKey,
  )}&sentry_version=7`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A long base64url run that looks like a secret: letters AND digits, and not a uuid (ids are kept). */
function longRun(run: string): string {
  return UUID.test(run) || !/\d/.test(run) || !/[A-Za-z]/.test(run) ? run : '[redacted]';
}

const SCRUBBERS: Array<[RegExp, string | ((m: string) => string)]> = [
  // credentials in a header or a key=value pair
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]'],
  [
    /\b(token|access_token|refresh_token|password|passwd|secret|api[_-]?key|key|code|signature|cookie|authorization)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
    '$1$2[redacted]',
  ],
  // JWT-shaped
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[redacted]'],
  // email addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  // long hex runs (tokens, hashes); uuids are kept: 8-4-4-4-12 never has a 24-char run
  [/\b[0-9a-fA-F]{24,}\b/g, '[redacted]'],
  // long base64url runs
  [/[A-Za-z0-9_-]{32,}={0,2}/g, longRun],
  // card-like numbers (13-19 digits, spaces or dashes allowed)
  [/\b\d(?:[ -]?\d){12,18}\b/g, '[redacted]'],
];

/** Removes what may identify a person or open an account from free text. */
export function scrubText(value: string, max = 2000): string {
  let out = String(value);
  for (const [re, by] of SCRUBBERS) {
    out = typeof by === 'string' ? out.replace(re, by) : out.replace(re, by);
  }
  return out.length > max ? `${out.slice(0, max)}...` : out;
}

/** A URL or path without its query and fragment (and without credentials), scrubbed. */
export function scrubUrl(value: string): string {
  let out = String(value).split(/[?#]/, 1)[0] ?? '';
  out = out.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
  return scrubText(out, 500);
}

export interface StackFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

/** Frames of a V8 (`at fn (file:1:2)`) or Hermes / Firefox / Safari (`fn@file:1:2`) stack, oldest first. */
export function parseStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n').slice(0, 100)) {
    const text = line.trim();
    let m = /^at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(text);
    let fn: string | undefined;
    let file: string | undefined;
    let ln: string | undefined;
    let col: string | undefined;
    if (m) {
      [, fn, file, ln, col] = m;
    } else if ((m = /^(?:(.*?)@)?(.+?):(\d+):(\d+)$/.exec(text)) && !text.startsWith('at ')) {
      [, fn, file, ln, col] = m;
    } else if ((m = /^at (.+?) \((native|address at .+)\)$/.exec(text))) {
      fn = m[1];
      file = m[2];
    } else {
      continue;
    }
    const filename = file ? scrubUrl(file) : undefined;
    frames.push({
      ...(filename ? { filename } : {}),
      function: fn ? scrubText(fn, 200) : '?',
      ...(ln ? { lineno: Number(ln) } : {}),
      ...(col ? { colno: Number(col) } : {}),
      in_app: !!filename && !/node_modules|^node:|^native$/.test(filename),
    });
  }
  return frames.reverse();
}

export type ErrorLevel = 'fatal' | 'error' | 'warning' | 'info';

export interface CaptureContext {
  tags?: Record<string, string | number | boolean | undefined | null>;
  level?: ErrorLevel;
  fingerprint?: string[];
}

export interface ErrorReporterOptions {
  dsn?: string | null;
  release?: string;
  environment?: string;
  platform: 'node' | 'javascript';
  serverName?: string;
  /** Tags on every event (role, app, ...). */
  tags?: Record<string, string | undefined>;
  fetch?: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ) => Promise<unknown>;
  /** Events a minute at most (default 30); the rest are dropped. */
  maxPerMinute?: number;
  /** Clock (tests). */
  now?: () => number;
}

export interface ErrorReporter {
  readonly enabled: boolean;
  /** Sends the error; returns the event id, or null when it was not sent (off, limited, duplicate). */
  captureException(err: unknown, ctx?: CaptureContext): string | null;
  /** Waits for the events in flight, at most `timeoutMs`. */
  flush(timeoutMs?: number): Promise<void>;
}

const URL_TAG = /(^|_)(url|path|route|href|referrer)$/i;

function eventId(): string {
  let id = '';
  for (let i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16);
  return id;
}

function cleanTags(
  tags: Record<string, string | number | boolean | undefined | null> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    const key = k.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 32);
    out[key] = URL_TAG.test(key) ? scrubUrl(String(v)) : scrubText(String(v), 200);
  }
  return out;
}

function describe(err: unknown): { type: string; value: string; stack?: string } {
  if (err instanceof Error) {
    return {
      type: err.name || 'Error',
      value: err.message ?? '',
      ...(err.stack ? { stack: err.stack } : {}),
    };
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const e = err as { name?: unknown; message?: unknown; stack?: unknown };
    return {
      type: typeof e.name === 'string' ? e.name : 'Error',
      value: String(e.message),
      ...(typeof e.stack === 'string' ? { stack: e.stack } : {}),
    };
  }
  return { type: 'Error', value: typeof err === 'string' ? err : 'Non-error value thrown' };
}

const DISABLED: ErrorReporter = {
  enabled: false,
  captureException: () => null,
  flush: () => Promise.resolve(),
};

export function createErrorReporter(options: ErrorReporterOptions): ErrorReporter {
  const dsn = parseDsn(options.dsn);
  const send = options.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  if (!dsn || !send) return DISABLED;
  const url = envelopeUrl(dsn);
  const now = options.now ?? (() => Date.now());
  const max = options.maxPerMinute ?? 30;
  const sentAt: number[] = [];
  const recent = new Map<string, number>();
  const inflight = new Set<Promise<unknown>>();
  const baseTags = cleanTags(options.tags);

  return {
    enabled: true,
    captureException(err, ctx = {}) {
      try {
        const t = now();
        const { type, value, stack } = describe(err);
        const message = scrubText(value);
        const key = `${type}:${message}`;
        const last = recent.get(key);
        if (last !== undefined && t - last < 60_000) return null;
        while (sentAt.length && t - sentAt[0]! >= 60_000) sentAt.shift();
        if (sentAt.length >= max) return null;
        sentAt.push(t);
        recent.set(key, t);
        if (recent.size > 500) recent.delete(recent.keys().next().value as string);

        const id = eventId();
        const timestamp = new Date(t).toISOString();
        const frames = parseStack(stack);
        const event = {
          event_id: id,
          timestamp,
          platform: options.platform,
          level: ctx.level ?? 'error',
          logger: 'assettracker',
          ...(options.release ? { release: scrubText(options.release, 200) } : {}),
          ...(options.environment ? { environment: scrubText(options.environment, 64) } : {}),
          ...(options.serverName ? { server_name: scrubText(options.serverName, 64) } : {}),
          tags: { ...baseTags, ...cleanTags(ctx.tags) },
          ...(ctx.fingerprint
            ? { fingerprint: ctx.fingerprint.map((f) => scrubText(f, 200)) }
            : {}),
          exception: {
            values: [
              {
                type: scrubText(type, 200),
                value: message,
                ...(frames.length ? { stacktrace: { frames } } : {}),
              },
            ],
          },
        };
        const body = [
          JSON.stringify({ event_id: id, sent_at: timestamp }),
          JSON.stringify({ type: 'event' }),
          JSON.stringify(event),
        ].join('\n');
        const p = Promise.resolve()
          .then(() =>
            send(url, {
              method: 'POST',
              headers: { 'content-type': 'text/plain;charset=UTF-8' },
              body,
            }),
          )
          .catch(() => undefined)
          .finally(() => inflight.delete(p));
        inflight.add(p);
        return id;
      } catch {
        return null;
      }
    },
    async flush(timeoutMs = 2000) {
      if (!inflight.size) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...inflight]),
        new Promise((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
