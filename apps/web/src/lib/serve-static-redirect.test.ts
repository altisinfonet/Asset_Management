// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * Independent security review 2026-12-16 (INFO 1): `serve-static.mjs --redirect-slash` built its `Location` from the
 * DECODED path, so `GET /%2Fevil.example%2F..%2Flogin` answered `Location: //evil.example/../login/`, a redirect to
 * another site. The redirect now keeps the path as it came (percent-encoded) and a path that decodes to `//` or `/\`
 * is refused.
 */
const get = (port: number, p: string) =>
  new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: p }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location }));
    })
      .on('error', reject)
      .end();
  });

describe('serve-static --redirect-slash (review 2026-12-16, INFO 1)', () => {
  let root: string;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'serve-static-redirect-'));
    mkdirSync(path.join(root, 'login'));
    writeFileSync(path.join(root, 'login', 'index.html'), '<p>login</p>');
    writeFileSync(path.join(root, '404.html'), '<p>404</p>');
    writeFileSync(path.join(root, 'index.html'), '<p>index</p>');
    server = createStaticServer({ root, redirectSlash: true });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });

  it('still adds the slash to its own directories, query kept', async () => {
    expect(await get(port, '/login?next=%2Fassets')).toEqual({
      status: 308,
      location: '/login/?next=%2Fassets',
    });
  });

  it('never redirects to another host', async () => {
    for (const p of [
      '/%2Fevil.example%2F..%2Flogin',
      '/%5Cevil.example%2F..%2Flogin',
      '//evil.example/../login',
    ]) {
      const res = await get(port, p);
      expect(res.location ?? '', p).not.toMatch(/^[/\\]{2}/);
      if (p.includes('%')) expect(res.status, p).toBe(400);
    }
  });
});
