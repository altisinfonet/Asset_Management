// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * Independent security review 2026-12-16 (INFO 3): the website's static server sent no anti-framing policy and no
 * HSTS. It now sends the headers of scripts/lib/security-headers.mjs (what the production edge must send too, ADR
 * 0002), and HSTS only when the request came over HTTPS.
 */
const get = (port: number, p: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>(
    (resolve, reject) => {
      request({ host: '127.0.0.1', port, path: p, headers }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      })
        .on('error', reject)
        .end();
    },
  );

describe('the website static server sends the security headers (review 2026-12-16, INFO 3)', () => {
  let root: string;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'site-static-'));
    writeFileSync(path.join(root, 'index.html'), '<p>home</p>');
    writeFileSync(path.join(root, '404.html'), '<p>404</p>');
    server = createStaticServer({ root });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  it('on a page and on the 404', async () => {
    for (const p of ['/', '/no-such-page']) {
      const res = await get(port, p);
      expect(res.headers['content-security-policy'], p).toContain("frame-ancestors 'none'");
      expect(res.headers['x-frame-options'], p).toBe('DENY');
      expect(res.headers['x-content-type-options'], p).toBe('nosniff');
      expect(res.headers['strict-transport-security'], p).toBeUndefined();
    }
  });

  it('HSTS only behind HTTPS', async () => {
    const res = await get(port, '/', { 'x-forwarded-proto': 'https' });
    expect(res.headers['strict-transport-security']).toMatch(/^max-age=\d+/);
  });
});
