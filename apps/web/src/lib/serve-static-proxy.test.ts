// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * AT-032: a hard reload briefly showed "API unreachable", the plain-text 502 of the local static server's
 * `/v1` proxy (`serve-static.mjs --proxy`, what the tester and the real-stack e2e run; production edges do
 * not use it). A connection the API had just closed (an idle keep-alive socket reused by Node's default
 * agent, or an API restarting) failed the first request of the reload. The proxy now opens a fresh
 * connection per request and tries a GET or HEAD once more before answering 502.
 */
const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

describe('serve-static --proxy (AT-032)', () => {
  let root: string;
  let upstream: Server;
  let proxy: Server;
  let calls: number;
  let dropFirst: boolean;

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'serve-static-'));
    writeFileSync(path.join(root, 'index.html'), '<!doctype html><p>app</p>');
    calls = 0;
    dropFirst = true;
    upstream = createServer((req, res) => {
      calls += 1;
      // the connection dies before an answer (what a reused socket the API closed looks like)
      if (dropFirst && calls === 1) {
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url, method: req.method }));
    });
    const upstreamPort = await listen(upstream);
    proxy = createStaticServer({ root, proxy: `http://127.0.0.1:${upstreamPort}` });
    await listen(proxy);
  });

  afterEach(async () => {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    await close(proxy);
    await close(upstream);
    rmSync(root, { recursive: true, force: true });
  });

  const base = () => `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  it('a GET whose connection drops is tried once more instead of answering "API unreachable"', async () => {
    const response = await fetch(`${base()}/v1/auth/me`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/v1/auth/me', method: 'GET' });
    expect(calls).toBe(2);
  });

  it('a POST is never sent twice: a dropped connection still answers 502', async () => {
    const response = await fetch(`${base()}/v1/auth/login`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(502);
    expect(await response.text()).toMatch(/^API unreachable/);
    expect(calls).toBe(1);
  });

  it('passes answers through unchanged', async () => {
    dropFirst = false;
    const response = await fetch(`${base()}/v1/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/v1/health', method: 'GET' });
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });

  it('AUDIT B.119: behind HTTPS a proxied answer carries HSTS too', async () => {
    dropFirst = false;
    const response = await fetch(`${base()}/v1/health`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });
});
