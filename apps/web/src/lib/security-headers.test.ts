// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withCspMeta } from '../../../../scripts/lib/export-csp.mjs';
import {
  EDGE_CSP,
  EDGE_SECURITY_HEADERS,
  WEB_META_DIRECTIVES,
  originList,
  webCsp,
} from '../../scripts/lib/security-headers.mjs';
import { createStaticServer } from '../../scripts/serve-static.mjs';

/**
 * SR-11 (security review 2026-12, ED-65): the web app must never be framed by another site. The edge header
 * set is written down once and the local static server (what the e2e suites run against) sends it.
 */
describe('edge security headers (SR-11)', () => {
  it('forbid framing and the risky defaults, and keep the camera for scanning', () => {
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
    expect(EDGE_CSP).toContain("object-src 'none'");
    expect(EDGE_CSP).toContain("base-uri 'none'");
    expect(EDGE_SECURITY_HEADERS['x-frame-options']).toBe('DENY');
    expect(EDGE_SECURITY_HEADERS['x-content-type-options']).toBe('nosniff');
    expect(EDGE_SECURITY_HEADERS['permissions-policy']).toContain('camera=(self)');
  });

  it("let Razorpay Checkout work (ED-79): its payment frame, and its popups' opener", () => {
    const policy = EDGE_SECURITY_HEADERS['permissions-policy'];
    expect(policy).toContain('payment=(self "https://api.razorpay.com"');
    expect(policy).not.toContain('payment=()');
    // the rest stays off
    expect(policy).toContain('microphone=()');
    expect(policy).toContain('geolocation=()');
    expect(EDGE_SECURITY_HEADERS['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    // still no framing of the app itself
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
  });

  it("let PayU's hosted checkout work (ED-85): the form POST to PayU's hosts", () => {
    expect(EDGE_CSP).toContain('https://*.payu.in');
    // no other site and no bare wildcard
    const formAction = EDGE_CSP.split('; ').find((d) => d.startsWith('form-action'));
    expect(formAction).toBe(
      "form-action 'self' https://sandbox.cashfree.com https://api.cashfree.com https://*.payu.in",
    );
  });

  it("let Paddle's overlay checkout pay (ED-89): its frames may use the Payment Request API", () => {
    const policy = EDGE_SECURITY_HEADERS['permissions-policy'];
    expect(policy).toContain('"https://buy.paddle.com" "https://sandbox-buy.paddle.com"');
    // SR-16: Paddle.js from its CDN, its overlay frames and its requests; still no framing of the app
    expect(WEB_META_DIRECTIVES[0]?.[1]).toContain('https://cdn.paddle.com');
    expect(EDGE_CSP).toContain(
      'frame-src https://api.razorpay.com https://buy.paddle.com https://sandbox-buy.paddle.com',
    );
    expect(EDGE_CSP).toContain('https://*.paddle.com');
    expect(EDGE_CSP).toContain("frame-ancestors 'none'");
  });

  it('SR-16: scripts only from this origin, the providers and by hash; nothing else by default', () => {
    expect(WEB_META_DIRECTIVES).toEqual([
      [
        'script-src',
        [
          "'self'",
          "'wasm-unsafe-eval'",
          'https://checkout.razorpay.com',
          'https://sdk.cashfree.com',
          'https://cdn.paddle.com',
        ],
      ],
    ]);
    expect(EDGE_CSP.startsWith("default-src 'none'; ")).toBe(true);
    // the page brings script-src (with its hashes); the header never allows inline or eval'd scripts
    expect(EDGE_CSP).not.toContain('script-src');
    expect(EDGE_CSP).not.toContain("'unsafe-eval'");
    expect(EDGE_CSP).toContain("object-src 'none'");
    expect(EDGE_CSP).toContain("base-uri 'none'");
    // an edge that cannot send per-page headers leaves scripts to the meta tag: no default-src there
    expect(webCsp({ defaultSrc: false })).not.toContain('default-src');
  });

  it('SR-16: the files origin and another API origin come from the configuration', () => {
    const csp = webCsp({
      filesOrigins: ['https://files.example.test'],
      apiOrigins: ['https://api.example.test'],
      https: true,
    });
    expect(csp).toContain("img-src 'self' data: blob: https://files.example.test");
    expect(csp).toContain("connect-src 'self' https://api.example.test https://files.example.test");
    expect(csp.endsWith('upgrade-insecure-requests')).toBe(true);
    expect(EDGE_CSP).not.toContain('upgrade-insecure-requests');
    expect(originList('https://files.example.test/bucket/, http://localhost:9000')).toEqual([
      'https://files.example.test',
      'http://localhost:9000',
    ]);
    expect(() => originList('javascript:alert(1)')).toThrow();
  });

  it('M6-MON-01: the error tracker origin is allowed only when error reporting is on', () => {
    expect(webCsp({ errorOrigins: ['https://errors.example.test'] })).toContain(
      "connect-src 'self' https://errors.example.test",
    );
    expect(EDGE_CSP).not.toContain('errors.example.test');
  });

  it("let Cashfree's subscription checkout open (ED-85): its form posts to Cashfree only", () => {
    expect(EDGE_CSP).toContain('https://sandbox.cashfree.com https://api.cashfree.com');
  });

  describe('the static server', () => {
    let root: string;
    let server: ReturnType<typeof createStaticServer>;
    let base: string;
    beforeAll(async () => {
      root = mkdtempSync(path.join(os.tmpdir(), 'edge-headers-'));
      mkdirSync(path.join(root, 'assets'), { recursive: true });
      writeFileSync(
        path.join(root, 'index.html'),
        withCspMeta(
          '<!doctype html><html><head><meta charSet="utf-8"/><title>x</title></head></html>',
          "script-src 'self' 'sha256-page'",
        ),
      );
      writeFileSync(path.join(root, '404.html'), '<!doctype html><title>404</title>');
      writeFileSync(path.join(root, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      server = createStaticServer({ root, filesOrigins: ['https://files.example.test'] });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      await new Promise<void>((r) => server.close(() => r()));
      rmSync(root, { recursive: true, force: true });
    });

    it('sends them on the page and on the SPA fallback', async () => {
      for (const url of ['/', '/assets/view?id=1']) {
        const res = await fetch(`${base}${url}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('x-frame-options')).toBe('DENY');
        expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      }
    });

    it("SR-16: a page's header carries its own script hashes; the files origin from the configuration", async () => {
      const csp = (await fetch(`${base}/`)).headers.get('content-security-policy') ?? '';
      expect(csp.startsWith("default-src 'none'; script-src 'self' 'sha256-page'; ")).toBe(true);
      expect(csp).toContain('https://files.example.test');
      // a page without its meta tag (the 404 fixture) runs no script at all
      const fallback = await fetch(`${base}/no/such/page`);
      expect(fallback.headers.get('content-security-policy')).not.toContain('script-src');
      // another file: the app's script sources without any hash (no inline script in an SVG opened directly)
      const svg = (await fetch(`${base}/icon.svg`)).headers.get('content-security-policy') ?? '';
      expect(svg).toContain("script-src 'self' 'wasm-unsafe-eval' https://checkout.razorpay.com");
      expect(svg).not.toContain('sha256');
    });

    it('AUDIT B.119: HSTS and upgrade-insecure-requests only behind HTTPS', async () => {
      const plain = await fetch(`${base}/`);
      expect(plain.headers.get('strict-transport-security')).toBeNull();
      expect(plain.headers.get('content-security-policy')).not.toContain('upgrade-insecure');
      const tls = await fetch(`${base}/`, { headers: { 'x-forwarded-proto': 'https' } });
      expect(tls.headers.get('strict-transport-security')).toBe(
        'max-age=31536000; includeSubDomains',
      );
      expect(tls.headers.get('content-security-policy')).toContain('upgrade-insecure-requests');
    });

    it('AUDIT B.119: reads only (405 with Allow), HEAD without a body, errors with the headers', async () => {
      const post = await fetch(`${base}/`, { method: 'POST', body: 'x' });
      expect(post.status).toBe(405);
      expect(post.headers.get('allow')).toBe('GET, HEAD');
      expect(post.headers.get('x-frame-options')).toBe('DENY');
      const head = await fetch(`${base}/`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
      const missing = await fetch(`${base}/_next/static/missing.js`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(missing.headers.get('x-content-type-options')).toBe('nosniff');
      // ZAP 10049 (DAST, AUDIT B.119): an error answer is never stored
      expect(missing.headers.get('cache-control')).toBe('no-store');
      expect(post.headers.get('cache-control')).toBe('no-store');
    });
  });
});
