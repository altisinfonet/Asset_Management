import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { OutboundPolicy, unmapped } from './ssrf.js';

/** Why an outbound request did not get an answer. */
export type OutboundErrorKind =
  'invalid-url' | 'blocked-address' | 'dns' | 'timeout' | 'tls' | 'network' | 'too-large';

export class OutboundError extends Error {
  constructor(
    readonly kind: OutboundErrorKind,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
  }
}

export interface OutboundResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export interface OutboundRequest {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  /** The request body (POST; webhooks, M5-HOOK-02). */
  body?: string | Buffer;
  /**
   * The TOTAL deadline of the request: DNS, connect, TLS, sending, the headers and the whole body must be done within
   * it, or the request is destroyed and fails with `timeout` (a server dripping one byte at a time cannot hold it;
   * security review 2026-12-16). Also the socket's idle timeout.
   */
  timeoutMs: number;
  /** The response body is cut off with `too-large` beyond this many bytes. */
  maxBytes: number;
  /** Keep the first `maxBytes` of a longer answer instead of failing with `too-large` (the webhook log). */
  truncate?: boolean;
  /** The resolver behind the guard (tests: a hostile resolver, DNS rebinding). Default `dns.lookup`. */
  resolve?: typeof dnsLookup;
}

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'EPROTO',
]);

/** Parses and checks the URL itself: scheme, no credentials, a host. */
export function parseOutboundUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new OutboundError('invalid-url', 'This is not a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new OutboundError('invalid-url', 'Only http and https URLs are allowed.');
  if (url.username || url.password)
    throw new OutboundError('invalid-url', 'The URL must not contain a user name or password.');
  if (!url.hostname) throw new OutboundError('invalid-url', 'The URL has no host.');
  return url;
}

/**
 * The DNS lookup of an outbound socket: resolves the name as usual, then refuses it when any address it gives is
 * not allowed by the policy (so the address checked is the address connected to: no DNS rebinding window).
 */
export function guardedLookup(
  policy: OutboundPolicy,
  resolve: typeof dnsLookup = dnsLookup,
): LookupFunction {
  return ((hostname: string, options: unknown, callback: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void;
    const opts = (typeof options === 'object' && options !== null ? options : {}) as {
      all?: boolean;
      family?: number;
    };
    resolve(hostname, { all: true, family: opts.family ?? 0 }, (err, addresses) => {
      if (err) return cb(err, opts.all ? [] : '', 0);
      const list = addresses as LookupAddress[];
      const refused = list.find((a) => !policy.addressAllowed(a.address));
      if (list.length === 0 || refused) {
        const e = new Error(
          `blocked address ${refused ? unmapped(refused.address) : '(none)'}`,
        ) as NodeJS.ErrnoException;
        e.code = 'EBLOCKED';
        return cb(e, opts.all ? [] : '', 0);
      }
      if (opts.all) return cb(null, list);
      return cb(null, list[0]!.address, list[0]!.family);
    });
  }) as LookupFunction;
}

/**
 * One outbound HTTP request under the SSRF policy. Redirects are NOT followed (the caller sees the 3xx). The body is
 * read up to `maxBytes`. Errors are `OutboundError`s with a kind a caller can turn into a plain sentence.
 */
export async function outboundRequest(
  policy: OutboundPolicy,
  target: string | URL,
  req: OutboundRequest,
): Promise<OutboundResponse> {
  const url = typeof target === 'string' ? parseOutboundUrl(target) : target;
  const hostAllowed = policy.hostAllowed(url);
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostAllowed && isIP(literal) !== 0 && !policy.addressAllowed(literal)) {
    throw new OutboundError(
      'blocked-address',
      `The address ${literal} is on a private or reserved network; the server will not connect to it.`,
    );
  }
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise<OutboundResponse>((resolveOuter, reject) => {
    let settled = false;
    const timer: { deadline?: NodeJS.Timeout } = {};
    const resolve = (r: OutboundResponse) => {
      clearTimeout(timer.deadline);
      resolveOuter(r);
    };
    const fail = (err: OutboundError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer.deadline);
      reject(err);
    };
    const request = lib.request(
      url,
      {
        method: req.method ?? 'GET',
        headers: req.headers,
        // a host named in the allow-list resolves normally; any other host through the guard
        ...(hostAllowed ? {} : { lookup: guardedLookup(policy, req.resolve) }),
        timeout: req.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > req.maxBytes && req.truncate) {
            chunks.push(chunk.subarray(0, chunk.length - (size - req.maxBytes)));
            if (settled) return;
            settled = true;
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            });
            res.destroy();
            request.destroy();
            return;
          }
          if (size > req.maxBytes) {
            res.destroy();
            request.destroy();
            fail(
              new OutboundError('too-large', `The answer is larger than ${req.maxBytes} bytes.`),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', (err) => fail(classify(err)));
      },
    );
    // the total deadline: covers connect, headers and body, unlike the socket's idle `timeout`
    timer.deadline = setTimeout(() => {
      fail(
        new OutboundError(
          'timeout',
          `No complete answer within ${Math.round(req.timeoutMs / 1000)} s.`,
        ),
      );
      request.destroy();
    }, req.timeoutMs);
    timer.deadline.unref();
    request.on('timeout', () => {
      request.destroy();
      fail(new OutboundError('timeout', `No answer within ${Math.round(req.timeoutMs / 1000)} s.`));
    });
    request.on('error', (err) => fail(classify(err)));
    request.end(req.body);
  });
}

function classify(err: unknown): OutboundError {
  const code = (err as NodeJS.ErrnoException).code ?? '';
  if (code === 'EBLOCKED')
    return new OutboundError(
      'blocked-address',
      'The host resolves to a private or reserved network address; the server will not connect to it.',
      err,
    );
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA')
    return new OutboundError('dns', 'The host name could not be resolved.', err);
  if (TLS_CODES.has(code) || /certificate|ssl|tls/i.test(String((err as Error).message)))
    return new OutboundError(
      'tls',
      `The secure connection failed (${code || 'TLS error'}): the certificate is not valid for this host or not trusted.`,
      err,
    );
  if (code === 'ETIMEDOUT') return new OutboundError('timeout', 'The connection timed out.', err);
  return new OutboundError(
    'network',
    `The connection failed (${code || (err as Error).message || 'network error'}).`,
    err,
  );
}
