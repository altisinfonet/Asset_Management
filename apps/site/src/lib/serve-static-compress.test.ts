// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/** AUDIT B.165: pages were sent uncompressed. Text answers are now sent as Brotli or gzip when the client accepts it. */
describe('the static server compresses text answers', () => {
  const page = `<!doctype html><html><head></head><body>${'<p>hello</p>'.repeat(500)}</body></html>`;
  const script = 'console.log("x");\n'.repeat(500);
  const png = Buffer.alloc(4096, 1);
  let root: string;
  let server: Server;
  let port: number;

  const get = (p: string, accept?: string, method = 'GET') =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const headers: Record<string, string> =
          accept === undefined ? {} : { 'accept-encoding': accept };
        request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
        })
          .on('error', reject)
          .end();
      },
    );

  beforeAll(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'serve-static-compress-'));
    mkdirSync(path.join(root, '_next', 'static'), { recursive: true });
    writeFileSync(path.join(root, 'index.html'), page);
    writeFileSync(path.join(root, '404.html'), page);
    writeFileSync(path.join(root, '_next', 'static', 'a.js'), script);
    writeFileSync(path.join(root, 'small.txt'), 'tiny');
    writeFileSync(path.join(root, 'picture.png'), png);
    server = createStaticServer({ root });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  it('prefers Brotli, with Vary and the length of the compressed body', async () => {
    for (const [p, text] of [
      ['/', page],
      ['/_next/static/a.js', script],
      ['/_next/static/a.js', script],
    ] as const) {
      const res = await get(p, 'gzip, deflate, br, zstd');
      expect(res.headers['content-encoding'], p).toBe('br');
      expect(res.headers.vary, p).toBe('Accept-Encoding');
      expect(res.headers['content-length'], p).toBe(String(res.body.length));
      expect(brotliDecompressSync(res.body).toString('utf8'), p).toBe(text);
    }
  });

  it('uses gzip when Brotli is not accepted or refused', async () => {
    for (const accept of ['gzip', 'br;q=0, gzip;q=0.5']) {
      const res = await get('/', accept);
      expect(res.headers['content-encoding'], accept).toBe('gzip');
      expect(gunzipSync(res.body).toString('utf8'), accept).toBe(page);
    }
  });

  it('sends the plain bytes when the client accepts neither, and still varies', async () => {
    for (const accept of [undefined, 'identity', 'gzip;q=0, br;q=0']) {
      const res = await get('/', accept);
      expect(res.headers['content-encoding'], accept).toBeUndefined();
      expect(res.headers.vary, accept).toBe('Accept-Encoding');
      expect(res.body.toString('utf8'), accept).toBe(page);
    }
  });

  it('compresses the 404 page, not images or very small files', async () => {
    const missing = await get('/no-such-page', 'gzip');
    expect(missing.headers['content-encoding']).toBe('gzip');
    const image = await get('/picture.png', 'gzip, br');
    expect(image.headers['content-encoding']).toBeUndefined();
    expect(image.body.equals(png)).toBe(true);
    const small = await get('/small.txt', 'gzip, br');
    expect(small.headers['content-encoding']).toBeUndefined();
  });

  it('answers HEAD with the headers of GET and no body', async () => {
    const full = await get('/', 'br');
    const head = await get('/', 'br', 'HEAD');
    expect(head.headers['content-encoding']).toBe('br');
    expect(head.headers['content-length']).toBe(full.headers['content-length']);
    expect(head.body.length).toBe(0);
  });
});
