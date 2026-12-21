// @ts-check
/**
 * For tests only: a small stand-in for the API's public settings (`GET /v1/public/settings` and its images), used by
 * the unit and browser tests of the website and the documentation site (service-branding.mjs, ED-103).
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';

/** @param {string} type @param {Buffer} data */
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/**
 * A PNG of one colour.
 * @param {number} width @param {number} height @param {[number, number, number]} rgb
 */
export function pngOf(width, height, rgb) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Starts the stand-in on a free port. `state` may be changed at any time: `settings` is what it answers, `handler`
 * takes over a request when it returns true.
 */
export async function startFakeBrandingApi() {
  const state = {
    settings: /** @type {any} */ ({
      support_email: 'help@example.test',
      logo: null,
      favicon: null,
    }),
    /** @type {((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean) | null} */
    handler: null,
    /** @type {string[]} */
    requests: [],
    /** @type {Map<string, Buffer>} */
    images: new Map(),
  };
  const server = createServer((req, res) => {
    const url = req.url ?? '';
    state.requests.push(url);
    if (state.handler?.(req, res)) return;
    const image = state.images.get(url);
    if (image) res.writeHead(200, { 'content-type': 'image/png' }).end(image);
    else if (url === '/v1/public/settings')
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify(state.settings));
    else res.writeHead(404).end();
  });
  /** @param {number} port */
  const listen = (port) =>
    /** @type {Promise<void>} */ (
      new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve()))
    );
  await listen(0);
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    state,
    url: `http://127.0.0.1:${port}`,
    /**
     * Adds a picture and returns it as the settings name it.
     * @param {Buffer} bytes @param {number} width @param {number} height
     */
    image(bytes, width, height) {
      const id = createHash('sha256').update(bytes).digest('hex');
      const url = `/v1/public/images/${id}.png`;
      state.images.set(url, bytes);
      return { url, width, height };
    },
    /** Goes away like an API that is stopped. */
    async down() {
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
    /** Comes back on the same address. */
    up: () => listen(port),
  };
}
