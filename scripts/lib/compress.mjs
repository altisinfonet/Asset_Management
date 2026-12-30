// @ts-check
/**
 * Compression for the static servers of the web app, the website and the docs (AUDIT B.165): text answers go out as
 * Brotli or gzip when the client's `Accept-Encoding` allows it (node:zlib only). Images, fonts, wasm and the search
 * index are already compressed and go as they are.
 *
 * Each distinct body is compressed once and kept (the exports do not change while a server runs, and the key is the
 * body's own hash, so a changed file or a branded page is never answered with old bytes).
 */
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

const TEXT = /^(text\/|image\/svg\+xml|application\/(javascript|json|xml|manifest\+json))/;
/** Below this the saving is not worth a header. */
const MIN_BYTES = 1024;
/** Compressed bytes kept in memory; the oldest entries go first. */
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

/** @type {Map<string, Buffer>} */
const cache = new Map();
let cached = 0;

/**
 * @param {string | undefined} accept  the request's Accept-Encoding
 * @returns {'br' | 'gzip' | null}  Brotli if accepted, else gzip; `q=0` refuses one
 */
export function pickEncoding(accept) {
  const q = new Map(
    (accept ?? '').split(',').map((part) => {
      const [name = '', ...params] = part.split(';').map((s) => s.trim().toLowerCase());
      const weight = params.find((p) => p.startsWith('q='));
      return [name, weight ? Number(weight.slice(2)) : 1];
    }),
  );
  const accepts = (/** @type {string} */ name) => (q.get(name) ?? q.get('*') ?? 0) > 0;
  return accepts('br') ? 'br' : accepts('gzip') ? 'gzip' : null;
}

/** @param {'br' | 'gzip'} encoding @param {Buffer} body */
async function compressed(encoding, body) {
  const key = `${encoding}:${createHash('sha256').update(body).digest('base64')}`;
  const known = cache.get(key);
  if (known) return known;
  const out =
    encoding === 'br'
      ? await brotli(body, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 6,
            [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
          },
        })
      : await gz(body, { level: 6 });
  if (!cache.has(key)) {
    cache.set(key, out);
    cached += out.length;
    for (const [oldest, bytes] of cache) {
      if (cached <= MAX_CACHE_BYTES) break;
      cache.delete(oldest);
      cached -= bytes.length;
    }
  }
  return out;
}

/**
 * The body to send and the headers that go with it, for a request with this `Accept-Encoding`.
 * @param {string | string[] | undefined} accept
 * @param {string} contentType
 * @param {Buffer | string} body
 * @returns {Promise<{ body: Buffer, headers: Record<string, string> }>}
 */
export async function compress(accept, contentType, body) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  /** @type {Record<string, string>} */
  const headers = {};
  let out = bytes;
  if (TEXT.test(contentType) && bytes.length >= MIN_BYTES) {
    // a cache must not give one client's encoding to another
    headers.vary = 'Accept-Encoding';
    const encoding = pickEncoding(Array.isArray(accept) ? accept.join(',') : accept);
    if (encoding) {
      out = await compressed(encoding, bytes);
      headers['content-encoding'] = encoding;
    }
  }
  headers['content-length'] = String(out.length);
  return { body: out, headers };
}
