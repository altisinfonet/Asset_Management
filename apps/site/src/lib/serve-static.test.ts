// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withCspMeta } from '../../../../scripts/lib/export-csp.mjs';
import { siteMetaDirectives } from '../../scripts/lib/security-headers.mjs';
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

  it('hides itself from search engines only when told to (SEARCH_NOINDEX, ED-104)', async () => {
    expect((await get(port, '/')).headers['x-robots-tag']).toBeUndefined();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [noindex, sent] of [
      ['true', 'noindex, nofollow'],
      ['false', undefined],
      ['', undefined],
    ] as const) {
      server = createStaticServer({ root, noindex });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      port = (server.address() as AddressInfo).port;
      for (const p of ['/', '/no-such-page', '/no-such-file.png']) {
        expect((await get(port, p)).headers['x-robots-tag'], `${noindex} ${p}`).toBe(sent);
      }
      if (noindex !== '') await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('HSTS only behind HTTPS', async () => {
    const res = await get(port, '/', { 'x-forwarded-proto': 'https' });
    expect(res.headers['strict-transport-security']).toMatch(/^max-age=\d+/);
    expect(res.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  });

  it("SR-16 (AUDIT B.119): the page's own scripts and API origin join a policy that allows nothing else", async () => {
    writeFileSync(
      path.join(root, 'index.html'),
      withCspMeta(
        '<!doctype html><html><head><meta charSet="utf-8"/></head></html>',
        siteMetaDirectives('https://api.example.test')
          .map(([name, sources]) => `${name} ${sources.join(' ')}`)
          .join('; ')
          .replace("script-src 'self'", "script-src 'self' 'sha256-page'"),
      ),
    );
    const csp = String((await get(port, '/')).headers['content-security-policy']);
    expect(csp).toMatch(
      /^default-src 'none'; script-src 'self' 'sha256-page'; connect-src 'self' https:\/\/api\.example\.test; style-src 'self'; /,
    );
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    // a page without its meta tag runs no script
    expect(
      String((await get(port, '/no-such-page')).headers['content-security-policy']),
    ).not.toContain('script-src');
  });

  it('AUDIT B.119: reads only; an error answer is never stored (ZAP 10049)', async () => {
    const res = await new Promise<{ status: number; cache: string | undefined }>(
      (resolve, reject) => {
        request({ host: '127.0.0.1', port, path: '/', method: 'POST' }, (r) => {
          r.resume();
          resolve({ status: r.statusCode ?? 0, cache: r.headers['cache-control'] });
        })
          .on('error', reject)
          .end('x');
      },
    );
    expect(res).toEqual({ status: 405, cache: 'no-store' });
  });
});
